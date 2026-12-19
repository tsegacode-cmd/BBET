const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync: Database } = require('node:sqlite');
const {
    installHostedGgrTriggers,
    executeWalletTransaction,
    normalizeMoney
} = require('../api-modules/provider-api');

function createDatabase() {
    const db = new Database(':memory:');
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            username TEXT NOT NULL,
            password TEXT NOT NULL,
            balance REAL NOT NULL DEFAULT 0,
            bonus_balance REAL NOT NULL DEFAULT 0
        );
        CREATE TABLE provider_partners (
            id INTEGER PRIMARY KEY,
            fee_percent REAL NOT NULL
        );
        CREATE TABLE provider_players (
            id INTEGER PRIMARY KEY,
            partner_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL
        );
        CREATE TABLE bets (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            game_type TEXT NOT NULL,
            game_name TEXT,
            stake_amount REAL,
            actual_win REAL,
            status TEXT,
            created_at TEXT
        );
        CREATE TABLE sport_prediction_slips (
            id TEXT PRIMARY KEY,
            user_id INTEGER NOT NULL,
            stake REAL NOT NULL,
            payout REAL DEFAULT 0,
            cashback REAL DEFAULT 0,
            status TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE lucky_wallet_ledger (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            kind TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
    `);
    return db;
}

function createTransactionRunner(db) {
    const tx = {
        query: async (sql, params = []) => {
            const translatedSql = sql
                .replace(/::(?:bigint|text|real|integer)\b/g, '')
                .replace(/CAST\(balance AS DOUBLE PRECISION\)/gi, 'CAST(balance AS REAL)')
                .replace(/\$\d+/g, '?');
            const returningId = /\bRETURNING\s+id\s*$/i.test(translatedSql);
            const statementSql = translatedSql.replace(/\s+RETURNING\s+id\s*$/i, '');
            if (/^\s*SELECT\b/i.test(statementSql)) {
                const rows = db.prepare(statementSql).all(...params);
                return { rows, rowCount: rows.length };
            }
            const result = db.prepare(statementSql).run(...params);
            return {
                rows: returningId ? [{ id: Number(result.lastInsertRowid) }] : [],
                rowCount: result.changes
            };
        }
    };

    return async details => {
        db.exec('BEGIN');
        try {
            const result = await executeWalletTransaction(tx, details);
            db.exec('COMMIT');
            return result;
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    };
}

test('hosted-game GGR triggers include settled bets and preserve the original fee rate', t => {
    const db = createDatabase();
    t.after(() => db.close());
    installHostedGgrTriggers(db);
    db.prepare('INSERT INTO users (id, username, password) VALUES (7, ?, ?)').run('provider-player', 'hash');
    db.prepare('INSERT INTO provider_partners (id, fee_percent) VALUES (1, 10)').run();
    db.prepare('INSERT INTO provider_players (id, partner_id, user_id) VALUES (1, 1, 7)').run();

    db.prepare(`INSERT INTO bets
        (id, user_id, game_type, game_name, stake_amount, actual_win, status, created_at)
        VALUES (11, 7, 'fast-keno', 'Fast Keno', 10, 0, 'open', '2026-11-14 10:00:00')`).run();
    assert.equal(db.prepare('SELECT SUM(ggr_delta) AS ggr FROM provider_hosted_ggr').get().ggr, 0);

    db.prepare('UPDATE provider_partners SET fee_percent = 20 WHERE id = 1').run();
    db.prepare("UPDATE bets SET actual_win = 5, status = 'settled' WHERE id = 11").run();
    const betReport = db.prepare(`
        SELECT stake_amount, payout_amount, ggr_delta, fee_percent, fee_delta
        FROM provider_hosted_ggr WHERE source_key = 'bets:11'
    `).get();
    assert.equal(betReport.stake_amount, 10);
    assert.equal(betReport.payout_amount, 5);
    assert.equal(betReport.ggr_delta, 5);
    assert.equal(betReport.fee_percent, 10);
    assert.equal(betReport.fee_delta, 0.5);
});

test('hosted sport-prediction GGR includes cashback in payout accounting', t => {
    const db = createDatabase();
    t.after(() => db.close());
    installHostedGgrTriggers(db);
    db.prepare('INSERT INTO users (id, username, password) VALUES (7, ?, ?)').run('provider-player', 'hash');
    db.prepare('INSERT INTO provider_partners (id, fee_percent) VALUES (1, 20)').run();
    db.prepare('INSERT INTO provider_players (id, partner_id, user_id) VALUES (1, 1, 7)').run();
    db.prepare(`INSERT INTO sport_prediction_slips
        (id, user_id, stake, payout, cashback, status, created_at)
        VALUES ('slip-1', 7, 100, 0, 0, 'open', '2026-11-14 10:00:00')`).run();
    db.prepare("UPDATE sport_prediction_slips SET status = 'lost', cashback = 2 WHERE id = 'slip-1'").run();

    const report = db.prepare(`
        SELECT stake_amount, payout_amount, ggr_delta, fee_delta
        FROM provider_hosted_ggr WHERE source_key = 'sport-prediction:slip-1'
    `).get();
    assert.equal(report.stake_amount, 100);
    assert.equal(report.payout_amount, 2);
    assert.equal(report.ggr_delta, 98);
    assert.equal(report.fee_delta, 19.6);
});

test('hosted virtual-football GGR settles multi-selection slips once', t => {
    const db = createDatabase();
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE virtual_football_bets (
            id INTEGER PRIMARY KEY,
            user_id INTEGER NOT NULL,
            stake REAL NOT NULL,
            odds REAL NOT NULL,
            combined_odds REAL,
            slip_id TEXT,
            hit INTEGER DEFAULT 0,
            status TEXT NOT NULL DEFAULT 'open',
            created_at TEXT
        );
    `);
    installHostedGgrTriggers(db);
    db.prepare('INSERT INTO users (id, username, password) VALUES (7, ?, ?)').run('provider-player', 'hash');
    db.prepare('INSERT INTO provider_partners (id, fee_percent) VALUES (1, 10)').run();
    db.prepare('INSERT INTO provider_players (id, partner_id, user_id) VALUES (1, 1, 7)').run();
    db.prepare(`INSERT INTO virtual_football_bets
        (id, user_id, stake, odds, combined_odds, slip_id, status, created_at)
        VALUES (1, 7, 10, 2, 6, 'winner', 'open', '2026-11-14 10:00:00'),
               (2, 7, 10, 3, 6, 'winner', 'open', '2026-11-14 10:00:00'),
               (3, 7, 10, 2, 4, 'loser', 'open', '2026-11-14 10:00:00'),
               (4, 7, 10, 2, 4, 'loser', 'open', '2026-11-14 10:00:00')`).run();

    db.prepare("UPDATE virtual_football_bets SET hit = 1, status = 'won' WHERE id = 1").run();
    db.prepare("UPDATE virtual_football_bets SET hit = 1, status = 'won' WHERE id = 2").run();
    db.prepare("UPDATE virtual_football_bets SET status = 'lost' WHERE id = 3").run();
    db.prepare("UPDATE virtual_football_bets SET status = 'lost' WHERE id = 4").run();

    const reports = db.prepare(`
        SELECT stake_amount, payout_amount, ggr_delta, fee_delta
        FROM provider_hosted_ggr ORDER BY source_key
    `).all();
    assert.equal(reports.length, 2);
    assert.equal(reports[0].stake_amount, 10);
    assert.equal(reports[0].payout_amount, 0);
    assert.equal(reports[0].ggr_delta, 10);
    assert.equal(reports[0].fee_delta, 1);
    assert.equal(reports[1].stake_amount, 10);
    assert.equal(reports[1].payout_amount, 60);
    assert.equal(reports[1].ggr_delta, -50);
    assert.equal(reports[1].fee_delta, -5);
});

test('hosted Lucky GGR counts ticket fees and prize credits from its wallet ledger', t => {
    const db = createDatabase();
    t.after(() => db.close());
    installHostedGgrTriggers(db);
    db.prepare('INSERT INTO users (id, username, password) VALUES (7, ?, ?)').run('provider-player', 'hash');
    db.prepare('INSERT INTO provider_partners (id, fee_percent) VALUES (1, 5)').run();
    db.prepare('INSERT INTO provider_players (id, partner_id, user_id) VALUES (1, 1, 7)').run();
    db.prepare(`INSERT INTO lucky_wallet_ledger (id, user_id, amount, kind, created_at)
        VALUES (1, 7, -20, 'bet', '2026-11-14 10:00:00'),
               (2, 7, 7, 'win', '2026-11-14 10:01:00')`).run();

    const report = db.prepare(`
        SELECT SUM(stake_amount) AS stakes, SUM(payout_amount) AS payouts,
               SUM(ggr_delta) AS ggr, SUM(fee_delta) AS fees
        FROM provider_hosted_ggr
    `).get();
    assert.equal(report.stakes, 20);
    assert.equal(report.payouts, 7);
    assert.equal(report.ggr, 13);
    assert.equal(report.fees, 0.65);
});

test('provider wallet transactions are idempotent and rollback the exact balance change', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, balance REAL NOT NULL, bonus_balance REAL NOT NULL DEFAULT 0, updated_at TEXT);
        CREATE TABLE provider_wallet_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER NOT NULL,
            player_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            external_player_id TEXT NOT NULL,
            reference TEXT NOT NULL,
            operation TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            product_id TEXT,
            round_reference TEXT,
            original_reference TEXT,
            stake_delta REAL NOT NULL,
            payout_delta REAL NOT NULL,
            ggr_delta REAL NOT NULL,
            fee_percent REAL NOT NULL,
            fee_delta REAL NOT NULL,
            bonus_delta REAL NOT NULL DEFAULT 0,
            cash_delta REAL NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(partner_id, reference)
        );
        CREATE UNIQUE INDEX idx_test_provider_rollback
            ON provider_wallet_ledger(partner_id, original_reference) WHERE operation = 'rollback';
        INSERT INTO users (id, balance) VALUES (7, 0);
    `);
    const applyTransaction = createTransactionRunner(db);
    const apply = details => applyTransaction({
        partnerId: 1,
        player: { id: 2, user_id: 7 },
        externalPlayerId: 'player-1',
        feePercent: 10,
        roundReference: null,
        originalReference: null,
        productId: null,
        ...details
    });

    await apply({ reference: 'deposit-1', operation: 'deposit', amount: 100 });
    const debit = {
        reference: 'debit-1',
        operation: 'debit',
        amount: 40,
        productId: 'fast-keno',
        roundReference: 'round-1'
    };
    assert.equal((await apply(debit)).balance, 60);
    assert.equal((await apply(debit)).duplicate, true);
    await assert.rejects(apply({ ...debit, amount: 41 }), { status: 409 });
    await assert.rejects(apply({ reference: 'debit-too-large', operation: 'debit', amount: 61 }), { status: 409 });

    await apply({ reference: 'credit-1', operation: 'credit', amount: 15, productId: 'fast-keno' });
    assert.equal((await apply({
        reference: 'rollback-debit-1',
        operation: 'rollback',
        amount: 40,
        originalReference: 'debit-1'
    })).balance, 115);
    assert.equal((await apply({
        reference: 'rollback-credit-1',
        operation: 'rollback',
        amount: 15,
        originalReference: 'credit-1'
    })).balance, 100);
    await assert.rejects(apply({
        reference: 'rollback-again',
        operation: 'rollback',
        amount: 15,
        originalReference: 'credit-1'
    }), { status: 409 });
    assert.equal(db.prepare('SELECT balance FROM users WHERE id = 7').get().balance, 100);
    const ggr = db.prepare('SELECT SUM(ggr_delta) AS value FROM provider_wallet_ledger').get().value;
    assert.equal(ggr, 0);
});

test('provider debits spend bonus funds first and rollback restores the original sources', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE users (
            id INTEGER PRIMARY KEY,
            balance REAL NOT NULL,
            bonus_balance REAL NOT NULL DEFAULT 0,
            updated_at TEXT
        );
        CREATE TABLE provider_wallet_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER NOT NULL,
            player_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            external_player_id TEXT NOT NULL,
            reference TEXT NOT NULL,
            operation TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            product_id TEXT,
            round_reference TEXT,
            original_reference TEXT,
            stake_delta REAL NOT NULL,
            payout_delta REAL NOT NULL,
            ggr_delta REAL NOT NULL,
            fee_percent REAL NOT NULL,
            fee_delta REAL NOT NULL,
            bonus_delta REAL NOT NULL DEFAULT 0,
            cash_delta REAL NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(partner_id, reference)
        );
        INSERT INTO users (id, balance, bonus_balance) VALUES (7, 100, 30);
    `);
    const applyTransaction = createTransactionRunner(db);
    const apply = details => applyTransaction({
        partnerId: 1,
        player: { id: 2, user_id: 7 },
        externalPlayerId: 'provider-player',
        feePercent: 10,
        roundReference: null,
        originalReference: null,
        productId: 'fast-keno',
        ...details
    });

    const debit = await apply({ reference: 'bonus-debit', operation: 'debit', amount: 50, roundReference: 'round-1' });
    assert.equal(debit.balance, 80);
    assert.equal(debit.bonusBalance, 0);
    assert.equal(db.prepare('SELECT balance, bonus_balance FROM users WHERE id = 7').get().bonus_balance, 0);

    await apply({
        reference: 'bonus-debit-rollback',
        operation: 'rollback',
        amount: 50,
        originalReference: 'bonus-debit'
    });
    const restored = db.prepare('SELECT balance, bonus_balance FROM users WHERE id = 7').get();
    assert.equal(restored.balance, 100);
    assert.equal(restored.bonus_balance, 30);

    const ledger = db.prepare(`
        SELECT bonus_delta, cash_delta FROM provider_wallet_ledger
        WHERE reference = 'bonus-debit'
    `).get();
    assert.equal(ledger.bonus_delta, 30);
    assert.equal(ledger.cash_delta, -20);
});

test('sandbox transactions use isolated balances and never change real player wallets', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, balance REAL NOT NULL, bonus_balance REAL NOT NULL DEFAULT 0, updated_at TEXT);
        CREATE TABLE provider_sandbox_players (
            id INTEGER PRIMARY KEY,
            partner_id INTEGER NOT NULL,
            balance REAL NOT NULL,
            updated_at TEXT
        );
        CREATE TABLE provider_sandbox_wallet_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER NOT NULL,
            player_id INTEGER NOT NULL,
            user_id INTEGER,
            external_player_id TEXT NOT NULL,
            reference TEXT NOT NULL,
            operation TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            product_id TEXT,
            round_reference TEXT,
            original_reference TEXT,
            stake_delta REAL NOT NULL,
            payout_delta REAL NOT NULL,
            ggr_delta REAL NOT NULL,
            fee_percent REAL NOT NULL,
            fee_delta REAL NOT NULL,
            bonus_delta REAL NOT NULL DEFAULT 0,
            cash_delta REAL NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(partner_id, reference)
        );
        CREATE UNIQUE INDEX idx_test_sandbox_rollback
            ON provider_sandbox_wallet_ledger(partner_id, original_reference)
            WHERE operation = 'rollback';
        INSERT INTO users (id, balance) VALUES (7, 900);
        INSERT INTO provider_sandbox_players (id, partner_id, balance) VALUES (2, 1, 0);
    `);
    const applyTransaction = createTransactionRunner(db);
    const apply = details => applyTransaction({
        partnerId: 1,
        player: { id: 2, user_id: null },
        externalPlayerId: 'sandbox-player',
        feePercent: 0,
        environment: 'sandbox',
        roundReference: null,
        originalReference: null,
        productId: null,
        ...details
    });

    await apply({ reference: 'test-deposit', operation: 'deposit', amount: 100 });
    const debit = { reference: 'test-debit', operation: 'debit', amount: 20, productId: 'fast-keno' };
    assert.equal((await apply(debit)).balance, 80);
    assert.equal((await apply(debit)).duplicate, true);
    await apply({ reference: 'test-credit', operation: 'credit', amount: 5, productId: 'fast-keno' });
    assert.equal((await apply({
        reference: 'test-rollback-debit',
        operation: 'rollback',
        amount: 20,
        originalReference: 'test-debit'
    })).balance, 105);
    assert.equal((await apply({
        reference: 'test-rollback-credit',
        operation: 'rollback',
        amount: 5,
        originalReference: 'test-credit'
    })).balance, 100);

    assert.equal(db.prepare('SELECT balance FROM users WHERE id = 7').get().balance, 900);
    assert.equal(db.prepare('SELECT balance FROM provider_sandbox_players WHERE id = 2').get().balance, 100);
    assert.equal(db.prepare('SELECT SUM(fee_delta) AS fees FROM provider_sandbox_wallet_ledger').get().fees, 0);
});

test('fund callbacks change wallet balance without accruing game revenue or fees', async t => {
    const db = new Database(':memory:');
    t.after(() => db.close());
    db.exec(`
        CREATE TABLE users (id INTEGER PRIMARY KEY, balance REAL NOT NULL, bonus_balance REAL NOT NULL DEFAULT 0, updated_at TEXT);
        CREATE TABLE provider_wallet_ledger (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            partner_id INTEGER NOT NULL,
            player_id INTEGER NOT NULL,
            user_id INTEGER NOT NULL,
            external_player_id TEXT NOT NULL,
            reference TEXT NOT NULL,
            operation TEXT NOT NULL,
            amount REAL NOT NULL,
            balance_before REAL NOT NULL,
            balance_after REAL NOT NULL,
            product_id TEXT,
            round_reference TEXT,
            original_reference TEXT,
            stake_delta REAL NOT NULL,
            payout_delta REAL NOT NULL,
            ggr_delta REAL NOT NULL,
            fee_percent REAL NOT NULL,
            fee_delta REAL NOT NULL,
            bonus_delta REAL NOT NULL DEFAULT 0,
            cash_delta REAL NOT NULL DEFAULT 0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO users (id, balance) VALUES (7, 0);
    `);
    const applyTransaction = createTransactionRunner(db);
    const apply = details => applyTransaction({
        partnerId: 1,
        player: { id: 2, user_id: 7 },
        externalPlayerId: 'fund-player',
        feePercent: 20,
        roundReference: null,
        originalReference: null,
        ...details
    });

    await apply({ reference: 'fund-deposit', operation: 'deposit', amount: 20, productId: null });
    await apply({ reference: 'fund-donation', operation: 'debit', amount: 10, productId: 'fund' });
    await apply({ reference: 'fund-return', operation: 'credit', amount: 2, productId: 'fund' });
    const report = db.prepare(`
        SELECT SUM(stake_delta) AS stakes, SUM(payout_delta) AS payouts,
               SUM(ggr_delta) AS ggr, SUM(fee_delta) AS fees
        FROM provider_wallet_ledger
    `).get();
    assert.equal(report.stakes, 0);
    assert.equal(report.payouts, 0);
    assert.equal(report.ggr, 0);
    assert.equal(report.fees, 0);
    assert.equal(db.prepare('SELECT balance FROM users WHERE id = 7').get().balance, 12);
});

test('provider money validation accepts decimal-cent amounts without floating-point false rejects', () => {
    assert.equal(normalizeMoney(0.29), 0.29);
    assert.equal(normalizeMoney('12.30'), 12.3);
    assert.throws(() => normalizeMoney(1.005));
});
