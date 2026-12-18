const crypto = require('crypto');
const { pool } = require('../database/db');
const { splitProfitAmount } = require('./agent-profit-share');
const {
    prioritizeAvailableCorepayRecipients,
    selectCorepayRecipient
} = require('./corepay-recipient-priority');
const CorepayPaymentOptions = require('../public/js/corepay-payment-options');
const ChildAgentShiftTimeFormat = require('../public/js/child-agent-shift-time-format');
const {
    buildBalancedChildAgentShifts,
    getCorepayEligibleChildAgents
} = require('./child-agent-shift-schedule');
const paymentVerification = require('./payment-verification');

function toPostgresSql(sql) {
    let index = 0;
    return sql.replace(/\?/g, () => `$${++index}`);
}

async function query(sql, params = []) {
    return pool.query(sql, params);
}

async function one(sql, params = []) {
    const result = await query(sql, params);
    return result.rows[0] || undefined;
}

async function all(sql, params = []) {
    const result = await query(sql, params);
    return result.rows;
}

async function run(sql, params = []) {
    const result = await query(sql, params);
    return {
        changes: result.rowCount,
        id: result.rows && result.rows[0] ? result.rows[0].id : undefined,
        rows: result.rows
    };
}

async function recordVerifyEtDeposit(client, sourceType, request, proof) {
    if (!proof) return false;
    const transactionId = paymentVerification.cleanVerifyEtTransactionNumber(proof.transactionId);
    const requestTransactionId =
        paymentVerification.cleanVerifyEtTransactionNumber(request.transaction_id);
    const requestReceiptMatch = String(request.transaction_id || '').match(
        /(?:https?:\/\/)?(?:mbreciept|apps)\.cbe\.com\.et\/[^\s,<>"']+/i
    );
    const requestReceiptUrl = requestReceiptMatch
        ? `${/^https?:\/\//i.test(requestReceiptMatch[0]) ? '' : 'https://'}${requestReceiptMatch[0]}`
            .replace(/[),.;!?]+$/, '')
        : '';
    const proofReceiptUrl = String(proof.receiptUrl || '').trim();
    const isCbeReceiptUrl = value =>
        /^https?:\/\/(?:mbreciept|apps)\.cbe\.com\.et\//i.test(String(value || '').trim());
    const cbeReceiptIdentity = sourceType === 'corepay' &&
        paymentVerification.verifyEtBankFromProvider(proof.provider) === 'cbe' &&
        isCbeReceiptUrl(proofReceiptUrl) &&
        /^FT[A-Z0-9]{6,}$/i.test(transactionId) &&
        (!request.transaction_id || requestReceiptUrl === proofReceiptUrl);
    const imageBackedIdentity = sourceType === 'corepay' && !requestTransactionId &&
        Boolean(request.receipt_data) && proof.receiptImageVerified === true;
    const receiptBackedIdentity = cbeReceiptIdentity || imageBackedIdentity;
    if (!transactionId || (requestTransactionId !== transactionId && !receiptBackedIdentity)) {
        throw Object.assign(new Error('Verify.ET reference does not match the pending deposit.'), {
            code: 'PAYMENT_VERIFICATION_REFERENCE_MISMATCH',
            status: 409
        });
    }
    const amountCents = Math.round(Number(request.amount) * 100);
    if (amountCents !== Number(proof.amountCents)) {
        throw Object.assign(new Error('Verify.ET amount does not match the pending deposit.'), {
            code: 'PAYMENT_VERIFICATION_AMOUNT_MISMATCH',
            status: 409
        });
    }
    if (proofReceiptUrl &&
        await paymentVerification.isVerifyEtReceiptAlreadyApproved(proofReceiptUrl, client)) {
        throw Object.assign(new Error('Verify.ET receipt URL was already approved for another deposit.'), {
            code: 'PAYMENT_VERIFICATION_DUPLICATE',
            status: 409
        });
    }
    const senderMetadata = proof.senderMetadata &&
        typeof proof.senderMetadata === 'object' ? proof.senderMetadata : {};
    const event = await client.query(`
        INSERT INTO payment_verification_events
            (transaction_id, amount_cents, currency, provider, payer_phone,
             raw_message, status, request_type, request_id, matched_at)
        VALUES ($1,$2,'ETB',$3,$4,$5,'matched',$6,$7,CURRENT_TIMESTAMP)
        ON CONFLICT (transaction_id) DO UPDATE SET
            provider = EXCLUDED.provider,
            payer_phone = EXCLUDED.payer_phone,
            raw_message = EXCLUDED.raw_message,
            status = 'matched',
            request_type = EXCLUDED.request_type,
            request_id = EXCLUDED.request_id,
            matched_at = CURRENT_TIMESTAMP
        WHERE payment_verification_events.status <> 'matched'
          AND payment_verification_events.amount_cents = EXCLUDED.amount_cents
          AND payment_verification_events.currency = 'ETB'
          AND (payment_verification_events.request_id IS NULL OR
               (payment_verification_events.request_type = EXCLUDED.request_type AND
                payment_verification_events.request_id = EXCLUDED.request_id))
        RETURNING id
    `, [
        transactionId,
        amountCents,
        String(proof.provider || ''),
        String(senderMetadata.phone || ''),
        JSON.stringify({
            result: proof.rawResult || {},
            senderMetadata,
            receiptUrl: proofReceiptUrl
        }).slice(0, 4000),
        sourceType,
        Number(request.id)
    ]);
    if (event.rowCount !== 1) {
        const existing = await client.query(
            `SELECT status, amount_cents, request_type, request_id
             FROM payment_verification_events
             WHERE transaction_id = $1::text
             FOR UPDATE`,
            [transactionId]
        );
        const prior = existing.rows[0];
        if (prior && Number(prior.amount_cents) !== amountCents) {
            throw Object.assign(new Error(
                `Verify.ET transaction amount mismatch: existing event is ${Number(prior.amount_cents) / 100} ETB.`
            ), {
                code: 'PAYMENT_VERIFICATION_AMOUNT_MISMATCH',
                status: 409
            });
        }
        throw Object.assign(new Error(
            prior?.status === 'matched'
                ? 'Verify.ET transaction was already applied.'
                : 'Verify.ET transaction is already associated with another deposit.'
        ), {
            code: 'PAYMENT_VERIFICATION_DUPLICATE',
            status: 409
        });
    }
    return true;
}

async function tableColumns(tableName) {
    const result = await pool.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = current_schema() AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return new Set(result.rows.map(row => row.column_name));
}

async function addColumnIfMissing(tableName, columnName, definition) {
    const columns = await tableColumns(tableName);
    if (!columns.has(columnName)) {
        await pool.query(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${columnName} ${definition}`);
    }
}

async function assignMerchantId(userId) {
    for (let attempt = 0; attempt < 100; attempt += 1) {
        const merchantId = String(crypto.randomInt(100000, 1000000));
        try {
            const result = await pool.query(`UPDATE users SET merchant_id = $1::text
                WHERE id = $2::bigint AND role IN ('master_agent', 'own_shop', 'agent')
                  AND merchant_id IS NULL RETURNING merchant_id`, [merchantId, userId]);
            if (result.rows[0]) return result.rows[0].merchant_id;
            const existing = await pool.query('SELECT merchant_id FROM users WHERE id = $1::bigint', [userId]);
            if (existing.rows[0] && existing.rows[0].merchant_id) return existing.rows[0].merchant_id;
        } catch (error) {
            if (error.code !== '23505') throw error;
        }
    }
    throw new Error(`Could not assign a unique merchant ID to agent ${userId}`);
}

async function initialize() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS fund_pool (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            balance REAL NOT NULL DEFAULT 0,
            updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO fund_pool (id, balance) VALUES (1, 0)
        ON CONFLICT (id) DO NOTHING;
        CREATE TABLE IF NOT EXISTS fund_ledger (
            id SERIAL PRIMARY KEY,
            user_id BIGINT,
            amount REAL NOT NULL,
            pool_balance_after REAL,
            kind TEXT NOT NULL,
            ref_table TEXT,
            ref_id BIGINT,
            note TEXT,
            created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS corepay_agent_presence (
            agent_id BIGINT PRIMARY KEY,
            last_seen TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS master_agent_corepay_availability (
            agent_id BIGINT PRIMARY KEY,
            enabled BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_corepay_payment_accounts (
            id SERIAL PRIMARY KEY,
            agent_id BIGINT NOT NULL,
            provider TEXT NOT NULL CHECK(provider IN ('telebirr', 'ebirr', 'cbe', 'bank')),
            bank_name TEXT NOT NULL DEFAULT '',
            account_holder TEXT NOT NULL,
            account_number TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(agent_id, provider, bank_name, account_holder, account_number)
        );
        CREATE TABLE IF NOT EXISTS corepay_requests (
            id SERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            agent_id BIGINT NOT NULL,
            cashier_id BIGINT,
            type TEXT NOT NULL CHECK(type IN ('deposit', 'withdraw')),
            amount REAL NOT NULL,
            method TEXT NOT NULL CHECK(method IN ('telebirr', 'cbe', 'ebirr')),
            recipient_account TEXT NOT NULL DEFAULT '',
            transaction_id TEXT NOT NULL DEFAULT '',
            receipt_mime TEXT,
            receipt_data BYTEA,
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
            agent_message TEXT NOT NULL DEFAULT '',
            reviewed_by TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS corepay_assignment_reservations (
            token TEXT PRIMARY KEY,
            user_id BIGINT NOT NULL,
            agent_id BIGINT NOT NULL,
            recipient_rule TEXT NOT NULL DEFAULT 'all',
            recipient_snapshot JSONB NOT NULL,
            payment_accounts_snapshot JSONB NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            expires_at TIMESTAMPTZ NOT NULL,
            consumed_request_id BIGINT,
            consumed_at TIMESTAMPTZ
        );
        CREATE TABLE IF NOT EXISTS agent_wallet_requests (
            id SERIAL PRIMARY KEY,
            agent_id BIGINT NOT NULL,
            type TEXT NOT NULL CHECK(type IN ('deposit', 'withdraw')),
            amount REAL NOT NULL,
            method TEXT NOT NULL CHECK(method IN ('telebirr', 'cbe', 'ebirr')),
            transaction_id TEXT NOT NULL DEFAULT '',
            recipient_account TEXT NOT NULL DEFAULT '',
            bank_name TEXT NOT NULL DEFAULT '',
            account_holder TEXT NOT NULL DEFAULT '',
            receipt_mime TEXT,
            receipt_data BYTEA,
            agent_message TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
            reviewed_by TEXT NOT NULL DEFAULT '',
            review_message TEXT NOT NULL DEFAULT '',
            profit_withdrawal BOOLEAN NOT NULL DEFAULT FALSE,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS merchant_wallet_requests (
            id BIGSERIAL PRIMARY KEY,
            agent_id BIGINT NOT NULL,
            customer_id BIGINT NOT NULL,
            merchant_id TEXT NOT NULL CHECK (merchant_id ~ '^[0-9]{6}$'),
            type TEXT NOT NULL CHECK (type IN ('deposit', 'withdraw')),
            amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
            status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
            reviewed_by TEXT NOT NULL DEFAULT '',
            customer_balance_before NUMERIC(12,2),
            customer_balance_after NUMERIC(12,2),
            agent_balance_before NUMERIC(12,2),
            agent_balance_after NUMERIC(12,2),
            profit_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
            profit_amount NUMERIC(12,2) NOT NULL DEFAULT 0,
            profit_settled BOOLEAN,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_wallet_payout_accounts (
            id SERIAL PRIMARY KEY,
            agent_id BIGINT NOT NULL,
            bank_name TEXT NOT NULL,
            account_holder TEXT NOT NULL,
            account_number TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(agent_id, bank_name, account_holder, account_number)
        );
        CREATE TABLE IF NOT EXISTS agent_corepay_shift_settings (
            agent_id BIGINT PRIMARY KEY,
            master_agent_id BIGINT NOT NULL,
            team_name TEXT NOT NULL,
            shift_start TIME NOT NULL,
            shift_duration_minutes SMALLINT NOT NULL CHECK(shift_duration_minutes BETWEEN 60 AND 1440),
            shift_enabled_date DATE,
            shift_account_eligible BOOLEAN NOT NULL DEFAULT FALSE,
            shift_group_number INTEGER CHECK(shift_group_number IS NULL OR shift_group_number >= 1),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_profit_payout_requests (
            id BIGSERIAL PRIMARY KEY,
            agent_id BIGINT NOT NULL,
            own_shop_id BIGINT NOT NULL,
            amount NUMERIC(12,2) NOT NULL CHECK(amount > 0),
            method TEXT NOT NULL CHECK(method IN ('telebirr', 'cbe', 'ebirr', 'bank')),
            bank_name TEXT NOT NULL DEFAULT '',
            account_holder TEXT NOT NULL DEFAULT '',
            account_number TEXT NOT NULL DEFAULT '',
            status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'accepted', 'rejected')),
            reviewed_by TEXT NOT NULL DEFAULT '',
            review_message TEXT NOT NULL DEFAULT '',
            balance_before NUMERIC(12,2),
            balance_after NUMERIC(12,2),
            own_shop_balance_before NUMERIC(12,2),
            own_shop_balance_after NUMERIC(12,2),
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_profit_settings (
            agent_id BIGINT PRIMARY KEY,
            deposit_profit_percent REAL NOT NULL DEFAULT 0,
            corepay_customer_deposit_profit_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
            withdraw_profit_percent REAL NOT NULL DEFAULT 0,
            merchant_deposit_profit_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
            merchant_withdraw_profit_percent NUMERIC(5,2) NOT NULL DEFAULT 0,
            withdrawal_availability_period TEXT NOT NULL DEFAULT 'none',
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS corepay_request_messages (
            id SERIAL PRIMARY KEY,
            request_id BIGINT NOT NULL,
            sender_role TEXT NOT NULL CHECK(sender_role IN ('root', 'agent', 'customer')),
            sender_id BIGINT,
            sender_name TEXT NOT NULL,
            recipient_role TEXT NOT NULL CHECK(recipient_role IN ('root', 'agent', 'customer')),
            recipient_id BIGINT,
            message TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
    `);

    await pool.query(`
        DO $$
        BEGIN
            IF NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'agent_corepay_shift_settings'
                  AND table_schema = current_schema()
                  AND column_name = 'shift_account_eligible'
            ) THEN
                ALTER TABLE agent_corepay_shift_settings
                    ADD COLUMN shift_account_eligible BOOLEAN NOT NULL DEFAULT FALSE;
                UPDATE agent_corepay_shift_settings settings
                SET shift_account_eligible = TRUE
                WHERE EXISTS (
                    SELECT 1 FROM agent_corepay_payment_accounts account
                    WHERE account.agent_id = settings.agent_id
                );
            END IF;
            IF EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'agent_corepay_shift_settings'
                  AND table_schema = current_schema()
                  AND column_name = 'shift_duration_hours'
            ) AND NOT EXISTS (
                SELECT 1 FROM information_schema.columns
                WHERE table_name = 'agent_corepay_shift_settings'
                  AND table_schema = current_schema()
                  AND column_name = 'shift_duration_minutes'
            ) THEN
                ALTER TABLE agent_corepay_shift_settings
                    DROP CONSTRAINT IF EXISTS agent_corepay_shift_settings_shift_duration_hours_check;
                ALTER TABLE agent_corepay_shift_settings
                    RENAME COLUMN shift_duration_hours TO shift_duration_minutes;
                ALTER TABLE agent_corepay_shift_settings
                    ALTER COLUMN shift_duration_minutes TYPE SMALLINT
                    USING (shift_duration_minutes * 60)::smallint;
            END IF;
        END $$;
    `);
    await pool.query(`
        ALTER TABLE agent_corepay_shift_settings
            ADD COLUMN IF NOT EXISTS shift_group_number INTEGER;
        ALTER TABLE agent_corepay_shift_settings
            DROP CONSTRAINT IF EXISTS agent_corepay_shift_settings_shift_group_number_check;
        ALTER TABLE agent_corepay_shift_settings
            ADD CONSTRAINT agent_corepay_shift_settings_shift_group_number_check
            CHECK (shift_group_number IS NULL OR shift_group_number >= 1);
    `);
    await pool.query(`
        UPDATE agent_corepay_shift_settings settings
        SET shift_account_eligible = TRUE,
            updated_at = CURRENT_TIMESTAMP
        WHERE settings.shift_account_eligible IS NOT TRUE
          AND EXISTS (
              SELECT 1 FROM agent_corepay_payment_accounts account
              WHERE account.agent_id = settings.agent_id
          )
    `);
    await pool.query(`
        ALTER TABLE agent_corepay_shift_settings
            DROP CONSTRAINT IF EXISTS agent_corepay_shift_settings_shift_duration_minutes_check;
        ALTER TABLE agent_corepay_shift_settings
            ADD CONSTRAINT agent_corepay_shift_settings_shift_duration_minutes_check
            CHECK (shift_duration_minutes BETWEEN 60 AND 1440);
    `);

    await pool.query(`
        ALTER TABLE agent_profit_payout_requests
        DROP CONSTRAINT IF EXISTS agent_profit_payout_requests_method_check;
        ALTER TABLE agent_profit_payout_requests
        ADD CONSTRAINT agent_profit_payout_requests_method_check
        CHECK (method IN ('telebirr', 'cbe', 'ebirr', 'bank'));
    `);

    await pool.query('CREATE INDEX IF NOT EXISTS idx_corepay_request_messages_request ON corepay_request_messages(request_id, created_at, id)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_agent_wallet_requests_status ON agent_wallet_requests(status, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_agent_wallet_requests_agent_status ON agent_wallet_requests(agent_id, status, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_corepay_requests_agent_status ON corepay_requests(agent_id, status, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_corepay_requests_status ON corepay_requests(status, created_at)');
    await pool.query('CREATE INDEX IF NOT EXISTS idx_corepay_requests_cashier_status ON corepay_requests(cashier_id, status, created_at)');
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_agent_profit_payout_agent_status
        ON agent_profit_payout_requests(agent_id, status, created_at DESC, id DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_agent_profit_payout_own_shop_status
        ON agent_profit_payout_requests(own_shop_id, status, created_at DESC, id DESC)`);

    await addColumnIfMissing('agent_wallet_requests', 'receipt_mime', 'TEXT');
    await addColumnIfMissing('agent_wallet_requests', 'receipt_data', 'BYTEA');
    await addColumnIfMissing('agent_wallet_requests', 'bank_name', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('agent_wallet_requests', 'account_holder', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('agent_wallet_requests', 'agent_message', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('agent_wallet_requests', 'profit_percent', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_wallet_requests', 'profit_amount', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_wallet_requests', 'profit_snapshot', 'INTEGER NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_profit_payout_requests', 'own_shop_balance_before', 'NUMERIC(12,2)');
    await addColumnIfMissing('agent_profit_payout_requests', 'own_shop_balance_after', 'NUMERIC(12,2)');

    await addColumnIfMissing('corepay_requests', 'bank_name', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'account_holder', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'account_number', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'payment_message', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'cashier_id', 'INTEGER');
    await addColumnIfMissing('corepay_requests', 'refunded_at', 'TIMESTAMPTZ');
    await addColumnIfMissing('corepay_requests', 'refund_reason', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'agent_transfer_amount', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing('corepay_requests', 'agent_wallet_transfer_applied', 'BOOLEAN NOT NULL DEFAULT FALSE');
    await addColumnIfMissing('corepay_requests', 'agent_withdrawal_debit_applied', 'BOOLEAN NOT NULL DEFAULT FALSE');
    await addColumnIfMissing('corepay_requests', 'finance_message', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('corepay_requests', 'profit_percent', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing('corepay_requests', 'profit_amount', 'REAL NOT NULL DEFAULT 0');
    await addColumnIfMissing('corepay_requests', 'child_agent_id', 'BIGINT');
    await addColumnIfMissing('corepay_requests', 'child_agent_profit_amount', 'NUMERIC(12,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('corepay_requests', 'profit_snapshot', 'INTEGER NOT NULL DEFAULT 0');
    await addColumnIfMissing('corepay_requests', 'profit_settled', 'BOOLEAN');
    await addColumnIfMissing('merchant_wallet_requests', 'profit_percent', 'NUMERIC(5,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('merchant_wallet_requests', 'profit_amount', 'NUMERIC(12,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('merchant_wallet_requests', 'child_agent_id', 'BIGINT');
    await addColumnIfMissing('merchant_wallet_requests', 'child_agent_profit_amount', 'NUMERIC(12,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('merchant_wallet_requests', 'profit_settled', 'BOOLEAN');
    await addColumnIfMissing('merchant_wallet_requests', 'transaction_id', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('merchant_wallet_requests', 'method', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('agent_profit_settings', 'merchant_deposit_profit_percent', 'NUMERIC(5,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_profit_settings', 'merchant_withdraw_profit_percent', 'NUMERIC(5,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_profit_settings', 'corepay_customer_deposit_profit_percent', 'NUMERIC(5,2) NOT NULL DEFAULT 0');
    await addColumnIfMissing('agent_profit_settings', 'withdrawal_availability_period', "TEXT NOT NULL DEFAULT 'none'");
    await pool.query(`UPDATE merchant_wallet_requests
        SET profit_settled = TRUE
        WHERE status = 'accepted' AND profit_settled IS NULL`);
    await addColumnIfMissing('users', 'corepay_visible', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('users', 'merchant_id', 'TEXT');
    await addColumnIfMissing('users', 'merchant_access_enabled', 'BOOLEAN NOT NULL DEFAULT FALSE');
    await addColumnIfMissing('users', 'merchant_deposit_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('users', 'merchant_withdraw_enabled', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('users', 'merchant_deposit_min_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'merchant_deposit_max_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'merchant_withdraw_min_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'merchant_withdraw_max_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'corepay_deposit_min_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'corepay_deposit_max_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'corepay_withdraw_min_amount', 'NUMERIC(12,2)');
    await addColumnIfMissing('users', 'corepay_withdraw_max_amount', 'NUMERIC(12,2)');
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_users_merchant_id_unique
        ON users(merchant_id) WHERE merchant_id IS NOT NULL`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_merchant_wallet_requests_agent_status
        ON merchant_wallet_requests(agent_id, status, created_at DESC, id DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_merchant_wallet_requests_customer
        ON merchant_wallet_requests(customer_id, created_at DESC, id DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_corepay_requests_child_agent_status
        ON corepay_requests(child_agent_id, status, updated_at)`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS idx_agent_corepay_shift_team_name
        ON agent_corepay_shift_settings(master_agent_id, LOWER(team_name))`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_corepay_assignment_reservations_load
        ON corepay_assignment_reservations(agent_id, expires_at)
        WHERE consumed_request_id IS NULL`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_merchant_requests_child_agent_status
        ON merchant_wallet_requests(child_agent_id, status, updated_at)`);

    const unassignedAgents = await pool.query(`SELECT id FROM users
        WHERE role IN ('master_agent', 'own_shop', 'agent') AND merchant_id IS NULL ORDER BY id`);
    for (const agent of unassignedAgents.rows) {
        await assignMerchantId(agent.id);
    }
}

const ready = initialize().catch(error => {
    console.error('[COREPAY] PostgreSQL initialization failed:', error.message);
});

// PostgreSQL compatibility surface for callers that import the store's db export.
const db = pool;
function normalizePreparedArgs(args) {
    const callback = typeof args[args.length - 1] === 'function' ? args.pop() : null;
    if (args.length === 1 && Array.isArray(args[0])) args = args[0];
    return { params: args, callback };
}

async function getMerchantById(merchantId) {
    await ready;
    const result = await pool.query(`SELECT id, merchant_id, fullname, username, phone, role,
            COALESCE(merchant_deposit_enabled, TRUE) AS merchant_deposit_enabled,
            COALESCE(merchant_withdraw_enabled, TRUE) AS merchant_withdraw_enabled,
            merchant_deposit_min_amount, merchant_deposit_max_amount,
            merchant_withdraw_min_amount, merchant_withdraw_max_amount
        FROM users
        WHERE merchant_id = $1::text AND role IN ('master_agent', 'own_shop', 'agent')
          AND COALESCE(status, 'active') = 'active'
          AND merchant_access_enabled = TRUE
          AND (COALESCE(merchant_deposit_enabled, TRUE) = TRUE
               OR COALESCE(merchant_withdraw_enabled, TRUE) = TRUE)`, [merchantId]);
    return result.rows[0] || null;
}

async function merchantRequestsAvailable() {
    await ready;
    const result = await pool.query(`SELECT EXISTS (
        SELECT 1 FROM users
        WHERE role IN ('master_agent', 'own_shop', 'agent')
          AND COALESCE(status, 'active') = 'active'
          AND COALESCE(merchant_access_enabled, FALSE) = TRUE
          AND (COALESCE(merchant_deposit_enabled, TRUE) = TRUE
               OR COALESCE(merchant_withdraw_enabled, TRUE) = TRUE)
    ) AS available`);
    return result.rows[0].available === true;
}

async function getChildAgentPaymentProfitSplit(customerId, recipientAgentId, type, profitAmount, executor = pool) {
    if (!['deposit', 'withdraw'].includes(type)) throw new Error('Unsupported customer payment type');
    const childStore = require('./agent-child-store');
    await childStore.ensureSchema();
    const childResult = await executor.query(`SELECT child_agent.id AS child_agent_id
        FROM users recipient
        JOIN users master ON master.id = CASE
            WHEN recipient.role = 'agent' THEN recipient.parent_agent_id
            ELSE recipient.id
        END
          AND master.role = 'master_agent'
        JOIN users child_agent ON child_agent.parent_agent_id = master.id
            AND child_agent.role = 'agent'
        LEFT JOIN users customer ON customer.id = $1::bigint
            AND customer.role = 'user'
        WHERE recipient.id = $2::bigint
          AND (
              (recipient.role = 'agent' AND child_agent.id = recipient.id)
              OR (recipient.role = 'master_agent' AND child_agent.id = customer.parent_agent_id)
          )
        LIMIT 1`, [customerId, recipientAgentId]);
    const childAgentId = childResult.rows[0]?.child_agent_id;
    if (!childAgentId) {
        return { childAgentId: null, childProfitAmount: 0, masterProfitAmount: Number(profitAmount) || 0 };
    }

    const enabledColumn = type === 'deposit' ? 'deposit_enabled' : 'withdraw_enabled';
    const shareColumn = type === 'deposit' ? 'deposit_share_percent' : 'withdraw_share_percent';
    const settingResult = await executor.query(`SELECT ${enabledColumn} AS enabled, ${shareColumn} AS share_percent
        FROM agent_child_profit_share_settings
        WHERE child_agent_id = CASE
            WHEN COALESCE((
                SELECT apply_all FROM agent_child_profit_share_settings WHERE child_agent_id = 0
            ), FALSE) THEN 0
            ELSE $1::bigint
        END`, [childAgentId]);
    const setting = settingResult.rows[0];
    if (!setting || setting.enabled !== true) {
        return { childAgentId: null, childProfitAmount: 0, masterProfitAmount: Number(profitAmount) || 0 };
    }
    const split = splitProfitAmount(profitAmount, setting.share_percent);
    return {
        childAgentId: Number(childAgentId),
        childProfitAmount: split.childProfit,
        masterProfitAmount: split.masterProfit
    };
}

async function ensureMerchantIdForOwner(userId) {
    await ready;
    const result = await pool.query(`SELECT merchant_id FROM users
        WHERE id = $1::bigint AND role IN ('master_agent', 'own_shop', 'agent')`, [userId]);
    if (!result.rows[0]) return null;
    return result.rows[0].merchant_id || assignMerchantId(userId);
}

async function createMerchantRequest({ userId, merchantId, type, amount, globalLimits, transactionId = '', provider = '' }) {
    await ready;
    const paymentLimits = require('./payment-limits');
    const merchantLimits = require('./merchant-limits');
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const ownerResult = await client.query(`SELECT owner.id, owner.merchant_id, owner.balance,
                merchant_deposit_min_amount, merchant_deposit_max_amount,
                merchant_withdraw_min_amount, merchant_withdraw_max_amount
            FROM users owner
            WHERE owner.merchant_id = $1::text
              AND owner.role IN ('master_agent', 'own_shop', 'agent')
              AND COALESCE(owner.status, 'active') = 'active'
              AND owner.merchant_access_enabled = TRUE
              AND (($2::text = 'deposit' AND COALESCE(owner.merchant_deposit_enabled, TRUE) = TRUE)
                   OR ($2::text = 'withdraw' AND COALESCE(owner.merchant_withdraw_enabled, TRUE) = TRUE))
              AND owner.id <> $3::bigint
            FOR UPDATE OF owner`, [merchantId, type, userId]);
        const owner = ownerResult.rows[0];
        if (!owner) {
            throw Object.assign(new Error('That merchant is unavailable or has disabled merchant requests.'), { status: 404 });
        }
        const applicableLimits = merchantLimits.getEffectiveMerchantLimits(globalLimits, {
            depositMinimum: owner.merchant_deposit_min_amount == null ? null : Number(owner.merchant_deposit_min_amount),
            depositMaximum: owner.merchant_deposit_max_amount == null ? null : Number(owner.merchant_deposit_max_amount),
            withdrawalMinimum: owner.merchant_withdraw_min_amount == null ? null : Number(owner.merchant_withdraw_min_amount),
            withdrawalMaximum: owner.merchant_withdraw_max_amount == null ? null : Number(owner.merchant_withdraw_max_amount)
        });
        const amountError = (await paymentLimits.walletAmountLimitMessage(type, Number(amount), applicableLimits)) ||
            merchantLimits.amountLimitMessage(type, Number(amount), applicableLimits);
        if (amountError) {
            throw Object.assign(new Error(amountError), { status: 400, code: 'MERCHANT_AMOUNT_OUT_OF_RANGE' });
        }
        const agentBalance = Number(owner.balance);
        if (type === 'deposit' && (!Number.isFinite(agentBalance) || agentBalance < Number(amount))) {
            throw Object.assign(new Error(
                'The agent cash amount is not sufficient to complete this customer deposit. Please ask the agent to add funds or use another agent.'
            ), { status: 409, code: 'INSUFFICIENT_MERCHANT_BALANCE' });
        }
        const profitSettings = await getAgentProfitSettings(Number(owner.id), client);
        const profitPercent = type === 'deposit'
            ? profitSettings.merchantDepositProfitPercent
            : profitSettings.merchantWithdrawProfitPercent;
        const profitAmount = Math.round((Number(amount) * profitPercent / 100) * 100) / 100;
        const split = await getChildAgentPaymentProfitSplit(userId, owner.id, type, profitAmount, client);
        const result = await client.query(`INSERT INTO merchant_wallet_requests
            (agent_id, customer_id, merchant_id, type, amount, transaction_id, method, profit_percent, profit_amount,
             child_agent_id, child_agent_profit_amount)
            VALUES ($1::bigint, $2::bigint, $3::text, $4::text, $5::numeric, $6::text,
                    $7::text, $8::numeric, $9::numeric, $10::bigint, $11::numeric)
            RETURNING id`, [
            owner.id, userId, owner.merchant_id, type, amount,
            String(transactionId || '').trim().slice(0, 120),
            String(provider || '').trim().slice(0, 30),
            profitPercent, profitAmount, split.childAgentId, split.childProfitAmount
        ]);
        await client.query('COMMIT');
        transactionStarted = false;
        const requestId = Number(result.rows[0].id);
        if (type === 'deposit') {
            try {
                await paymentVerification.queueVerifyEtVerification({
                    sourceType: 'merchant',
                    sourceRequestId: requestId,
                    transactionId,
                    provider,
                    settlementAccount: '',
                    amount
                });
            } catch (error) {
                console.error(`[PAYMENT VERIFY] Could not submit Merchant ID request #${requestId}:`, error.message);
            }
        }
        return requestId;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Merchant request creation rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function listMerchantRequests(
    agentId,
    { page = 1, pageSize = 20, status = 'all', type = 'all', from = null, to = null } = {}
) {
    await ready;
    const conditions = ['r.agent_id = $1::bigint'];
    const params = [agentId];
    if (['pending', 'accepted', 'rejected'].includes(status)) {
        params.push(status);
        conditions.push(`r.status = $${params.length}::text`);
    }
    if (['deposit', 'withdraw'].includes(type)) {
        params.push(type);
        conditions.push(`r.type = $${params.length}::text`);
    }
    if (from) {
        params.push(from);
        conditions.push(`r.created_at >= $${params.length}::timestamptz`);
    }
    if (to) {
        params.push(to);
        conditions.push(`r.created_at < $${params.length}::timestamptz`);
    }
    const where = conditions.join(' AND ');
    const totalResult = await pool.query(`SELECT COUNT(*) AS count
        FROM merchant_wallet_requests r WHERE ${where}`, params);
    const total = Number(totalResult.rows[0] && totalResult.rows[0].count) || 0;
    const totalPages = Math.ceil(total / pageSize);
    const safePage = Math.min(page, Math.max(totalPages, 1));
    const limitIndex = params.length + 1;
    const offsetIndex = params.length + 2;
    const result = await pool.query(`SELECT r.id, r.agent_id, r.customer_id, r.merchant_id, r.type,
            r.amount, r.status, r.reviewed_by, r.customer_balance_before, r.customer_balance_after,
            r.agent_balance_before, r.agent_balance_after, r.profit_percent, r.profit_amount,
            r.profit_amount - COALESCE(r.child_agent_profit_amount, 0) AS master_profit_amount,
            CASE WHEN owner.role = 'agent' AND r.child_agent_id = owner.id
                THEN COALESCE(r.child_agent_profit_amount, 0)
                ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
            END AS agent_profit_amount,
            CASE WHEN COALESCE(r.profit_amount, 0) > 0
                THEN ROUND(COALESCE(r.child_agent_profit_amount, 0)::numeric * 100 /
                    r.profit_amount::numeric, 2)
                ELSE 0
            END AS child_agent_share_percent,
            r.profit_settled,
            r.child_agent_id, r.child_agent_profit_amount,
            r.created_at, r.updated_at,
            customer.fullname AS customer_fullname, customer.username AS customer_username,
            customer.phone AS customer_phone
        FROM merchant_wallet_requests r
        JOIN users customer ON customer.id = r.customer_id
        LEFT JOIN users owner ON owner.id = r.agent_id
        WHERE ${where}
        ORDER BY r.created_at DESC, r.id DESC
        LIMIT $${limitIndex}::integer OFFSET $${offsetIndex}::integer`,
    [...params, pageSize, (safePage - 1) * pageSize]);
    return { requests: result.rows, total, page: safePage, pageSize, totalPages };
}

async function reviewMerchantRequest(id, agentId, decision, reviewer) {
    await ready;
    if (!['accept', 'reject'].includes(decision)) {
        throw Object.assign(new Error('Choose accept or reject'), { status: 400 });
    }
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(`SELECT * FROM merchant_wallet_requests
            WHERE id = $1::bigint AND agent_id = $2::bigint FOR UPDATE`, [id, agentId]);
        const request = requestResult.rows[0];
        if (!request) throw Object.assign(new Error('Merchant request not found'), { status: 404 });
        if (request.status !== 'pending') {
            throw Object.assign(new Error(`This merchant request has already been ${request.status}`), { status: 409 });
        }

        let balanceChanges = {
            customerBefore: null,
            customerAfter: null,
            agentBefore: null,
            agentAfter: null
        };
        let profitSettled = null;
        if (decision === 'accept') {
            if (request.type === 'deposit') {
                const verification = await paymentVerification.requireVerifiedDeposit(
                    'merchant',
                    Number(request.id),
                    request.transaction_id,
                    request.amount
                );
                if (!verification.ok) {
                    throw Object.assign(new Error(verification.message), { status: 409 });
                }
            }
            const childProfitAmount = Math.round((Number(request.child_agent_profit_amount) || 0) * 100) / 100;
            const profitAmount = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
            if (childProfitAmount < 0 || childProfitAmount > profitAmount) {
                throw new Error('Merchant child-agent profit split is invalid');
            }
            const accountIds = [request.customer_id, request.agent_id];
            if (request.child_agent_id) accountIds.push(request.child_agent_id);
            const lockedUsers = await client.query(`SELECT id, balance, role, parent_agent_id FROM users
                WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`, [accountIds]);
            const balances = new Map(lockedUsers.rows.map(user => [
                String(user.id), { balance: Number(user.balance) || 0, role: user.role }
            ]));
            if (balances.size !== new Set(accountIds.map(String)).size) throw new Error('Customer or merchant account no longer exists');
            const customerBefore = balances.get(String(request.customer_id)).balance;
            const agentAccount = balances.get(String(request.agent_id));
            if (!['master_agent', 'own_shop', 'agent'].includes(agentAccount.role)) {
                throw new Error('Merchant owner account no longer exists');
            }
            const agentBefore = agentAccount.balance;
            const amount = Number(request.amount);
            const childShareApplies = agentAccount.role === 'agent' && Boolean(request.child_agent_id);
            if (childShareApplies && String(request.child_agent_id) !== String(request.agent_id)) {
                throw new Error('Merchant Child Agent share does not match the assigned Child Agent');
            }
            const parentAgentId = childShareApplies ? Number(agentAccount.parent_agent_id) : null;
            if (childShareApplies) {
                if (!accountIds.includes(parentAgentId)) accountIds.push(parentAgentId);
                const parentResult = await client.query(
                    `SELECT id, balance, role FROM users
                     WHERE id = $1::bigint AND role = 'master_agent' FOR UPDATE`,
                    [parentAgentId]
                );
                if (!parentResult.rows[0]) throw new Error('Parent Master Agent account no longer exists');
                balances.set(String(parentAgentId), {
                    balance: Number(parentResult.rows[0].balance) || 0,
                    role: parentResult.rows[0].role
                });
            }
            const agentProfitAmount = childShareApplies
                ? childProfitAmount
                : profitAmount - childProfitAmount;
            const masterProfitAmount = childShareApplies
                ? profitAmount - childProfitAmount
                : agentProfitAmount;
            const childAgentAccount = request.child_agent_id
                ? balances.get(String(request.child_agent_id))
                : null;
            const childAgentBefore = childAgentAccount?.balance;
            if (request.child_agent_id && (!childAgentAccount || childAgentAccount.role !== 'agent')) {
                throw new Error('Child Agent account for the profit share no longer exists');
            }
            profitSettled = profitAmount <= 0;
            if (request.type === 'deposit' && agentBefore < amount) {
                throw Object.assign(new Error(
                    agentAccount.role === 'agent'
                        ? 'The Child Agent Grand Balance is not sufficient to complete this deposit. Add funds or use another payment agent.'
                        : 'The agent cash amount is not sufficient to complete this customer deposit. Please ask the agent to add funds or use another agent.'
                ), { status: 409 });
            }
            if (request.type === 'withdraw' && customerBefore < amount) {
                throw Object.assign(new Error('The customer balance is no longer sufficient for this withdrawal'), { status: 409 });
            }
            const customerAfter = Math.round((customerBefore + (request.type === 'deposit' ? amount : -amount)) * 100) / 100;
            let poolBalanceAfter = null;
            if (profitAmount > 0) {
                const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
                if (!poolResult.rows[0]) {
                    throw Object.assign(new Error('The platform fund pool is unavailable'), { status: 503 });
                }
                const poolBalance = Number(poolResult.rows[0].balance);
                if (!Number.isFinite(poolBalance)) {
                    throw Object.assign(new Error('The platform fund pool balance is invalid'), { status: 503 });
                }
                poolBalanceAfter = Math.round((poolBalance - profitAmount) * 100) / 100;
                await client.query(`UPDATE fund_pool
                    SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                    WHERE id = 1`, [poolBalanceAfter]);
                await client.query(`INSERT INTO fund_ledger
                    (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                    VALUES ($1::bigint, $2::numeric, $3::numeric, 'merchant_agent_profit',
                            'merchant_wallet_requests', $4::bigint, $5::text)`,
                [request.agent_id, -profitAmount, poolBalanceAfter, request.id,
                    `Merchant ID ${request.type} profit at ${Number(request.profit_percent) || 0}%; Master Agent ${masterProfitAmount}, Child Agent ${childProfitAmount}`]);
                profitSettled = true;
            }
            const agentAfter = Math.round((agentBefore + (request.type === 'deposit' ? -amount : amount) +
                (profitSettled ? agentProfitAmount : 0)) * 100) / 100;
            await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2::bigint`, [customerAfter, request.customer_id]);
            await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2::bigint`, [agentAfter, request.agent_id]);
            if (childShareApplies && childProfitAmount > 0 && profitSettled &&
                String(request.child_agent_id) === String(request.agent_id)) {
                const childBalanceBeforeProfit = Math.round((agentBefore +
                    (request.type === 'deposit' ? -amount : amount)) * 100) / 100;
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                           $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                    FROM users WHERE id = $5::bigint AND role = 'agent'`,
                [childProfitAmount, `merchant:${request.id}:child`, childBalanceBeforeProfit,
                    agentAfter, request.agent_id]);
            }
            if (childShareApplies && masterProfitAmount > 0) {
                const parentBefore = balances.get(String(parentAgentId)).balance;
                const parentAfter = Math.round((parentBefore + masterProfitAmount) * 100) / 100;
                await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $2::bigint AND role = 'master_agent'`,
                [parentAfter, parentAgentId]);
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                           $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                    FROM users WHERE id = $5::bigint AND role = 'master_agent'`,
                [masterProfitAmount, `merchant:${request.id}:master`, parentBefore, parentAfter, parentAgentId]);
            }
            if (childProfitAmount > 0 && profitSettled &&
                String(request.child_agent_id) !== String(request.agent_id)) {
                const childAgentAfter = Math.round((childAgentBefore + childProfitAmount) * 100) / 100;
                const childUpdate = await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $2::bigint AND role = 'agent'`,
                [childAgentAfter, request.child_agent_id]);
                if (!childUpdate.rowCount) throw new Error('Child Agent account for the profit share changed during settlement');
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                           $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                    FROM users WHERE id = $5::bigint AND role = 'agent'`,
                [childProfitAmount, `merchant:${request.id}`, childAgentBefore, childAgentAfter, request.child_agent_id]);
            }
            balanceChanges = { customerBefore, customerAfter, agentBefore, agentAfter };
        }

        const status = decision === 'accept' ? 'accepted' : 'rejected';
        const updated = await client.query(`UPDATE merchant_wallet_requests
            SET status = $1::text, reviewed_by = $2::text,
                customer_balance_before = $3::numeric, customer_balance_after = $4::numeric,
                agent_balance_before = $5::numeric, agent_balance_after = $6::numeric,
                profit_settled = CASE WHEN $1::text = 'accepted' THEN $9::boolean ELSE profit_settled END,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = $7::bigint AND agent_id = $8::bigint AND status = 'pending'
            RETURNING id, type, amount, profit_percent, profit_amount, child_agent_profit_amount,
                profit_settled, status, reviewed_by, updated_at`,
        [status, reviewer, balanceChanges.customerBefore, balanceChanges.customerAfter,
            balanceChanges.agentBefore, balanceChanges.agentAfter, id, agentId, profitSettled]);
        if (!updated.rows[0]) throw Object.assign(new Error('Merchant request changed while being reviewed'), { status: 409 });
        await client.query('COMMIT');
        transactionStarted = false;
        return updated.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Merchant request review rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function settlePendingAgentWalletDepositProfits() {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const pendingResult = await client.query(`SELECT r.id, r.agent_id, r.profit_percent, r.profit_amount
            FROM agent_wallet_requests r
            WHERE r.type = 'deposit' AND r.status = 'accepted' AND r.profit_amount > 0
              AND NOT EXISTS (
                  SELECT 1 FROM fund_ledger l
                  WHERE l.kind = 'agent_wallet_agent_profit'
                    AND l.ref_table = 'agent_wallet_requests' AND l.ref_id = r.id
              )
            ORDER BY r.created_at, r.id
            FOR UPDATE OF r SKIP LOCKED`);
        if (!pendingResult.rows.length) {
            await client.query('COMMIT');
            transactionStarted = false;
            return { settledCount: 0, settledAmount: 0 };
        }

        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
        let remainingPoolBalance = Number(poolResult.rows[0] && poolResult.rows[0].balance);
        if (!Number.isFinite(remainingPoolBalance)) {
            throw new Error('The platform fund pool balance is unavailable or invalid');
        }
        let settledAmount = 0;
        for (const request of pendingResult.rows) {
            const profitAmount = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
            if (profitAmount <= 0) continue;
            remainingPoolBalance = Math.round((remainingPoolBalance - profitAmount) * 100) / 100;
            settledAmount = Math.round((settledAmount + profitAmount) * 100) / 100;
            await client.query(`INSERT INTO fund_ledger
                (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                VALUES ($1::bigint, $2::numeric, $3::numeric, 'agent_wallet_agent_profit',
                        'agent_wallet_requests', $4::bigint, $5::text)`,
            [request.agent_id, -profitAmount, remainingPoolBalance, request.id,
                `Agent wallet deposit profit at ${Number(request.profit_percent) || 0}%`]);
        }
        if (settledAmount > 0) {
            await client.query(`UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = 1`, [remainingPoolBalance]);
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return { settledCount: pendingResult.rows.length, settledAmount };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Agent wallet profit settlement rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function settlePendingMerchantProfits() {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const pendingResult = await client.query(`SELECT id, agent_id, type, profit_percent, profit_amount,
                child_agent_id, child_agent_profit_amount
            FROM merchant_wallet_requests
            WHERE status = 'accepted' AND profit_settled = FALSE AND profit_amount > 0
            ORDER BY created_at, id
            FOR UPDATE SKIP LOCKED`);
        if (!pendingResult.rows.length) {
            await client.query('COMMIT');
            transactionStarted = false;
            return { settledCount: 0, settledAmount: 0 };
        }

        const agentIds = [...new Set(pendingResult.rows.flatMap(request => [
            String(request.agent_id),
            ...(request.child_agent_id
                ? [String(request.child_agent_id)]
                : [])
        ]))];
        const agentsResult = await client.query(`SELECT id, balance, role, parent_agent_id FROM users
            WHERE id = ANY($1::bigint[])
               OR id IN (
                   SELECT parent_agent_id FROM users
                   WHERE id = ANY($1::bigint[]) AND role = 'agent'
               )
            ORDER BY id FOR UPDATE`, [agentIds]);
        const agents = new Map(agentsResult.rows.map(agent => [
            String(agent.id),
            {
                balance: Number(agent.balance) || 0,
                originalBalance: Number(agent.balance) || 0,
                role: agent.role,
                parentAgentId: agent.parent_agent_id == null ? null : String(agent.parent_agent_id)
            }
        ]));
        if (agentIds.some(agentId => !agents.has(agentId))) {
            throw new Error('An agent account for pending Merchant ID profit no longer exists');
        }

        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
        const poolBalance = Number(poolResult.rows[0] && poolResult.rows[0].balance);
        if (!Number.isFinite(poolBalance)) throw new Error('The platform fund pool balance is unavailable or invalid');
        let remainingPoolBalance = poolBalance;
        let settledAmount = 0;
        let settledCount = 0;

        for (const request of pendingResult.rows) {
            const profitAmount = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
            if (profitAmount <= 0) continue;
            const childProfitAmount = Math.round((Number(request.child_agent_profit_amount) || 0) * 100) / 100;
            if (childProfitAmount < 0 || childProfitAmount > profitAmount) {
                throw new Error(`Merchant request ${request.id} has an invalid Child Agent profit split`);
            }

            remainingPoolBalance = Math.round((remainingPoolBalance - profitAmount) * 100) / 100;
            const masterProfitAmount = profitAmount - childProfitAmount;
            const ownerAgent = agents.get(String(request.agent_id));
            if (!ownerAgent || !['master_agent', 'own_shop', 'agent'].includes(ownerAgent.role)) {
                throw new Error(`Merchant owner for request ${request.id} no longer exists`);
            }
            if (ownerAgent.role === 'agent' && request.child_agent_id &&
                String(request.child_agent_id) !== String(request.agent_id)) {
                throw new Error(`Merchant request ${request.id} has a Child Agent share assigned to another agent`);
            }
            const childAgentIsOwner = Boolean(request.child_agent_id) &&
                ownerAgent.role === 'agent' &&
                String(request.child_agent_id) === String(request.agent_id);
            const masterProfitRecipient = childAgentIsOwner
                ? agents.get(ownerAgent.parentAgentId)
                : ownerAgent;
            if (childAgentIsOwner &&
                (!masterProfitRecipient || masterProfitRecipient.role !== 'master_agent')) {
                throw new Error(`Parent Master Agent for Merchant request ${request.id} no longer exists`);
            }
            const masterBalanceBefore = masterProfitRecipient.balance;
            masterProfitRecipient.balance =
                Math.round((masterProfitRecipient.balance + masterProfitAmount) * 100) / 100;
            let childAgent = null;
            let childBalanceBefore = 0;
            if (childProfitAmount > 0) {
                childAgent = agents.get(String(request.child_agent_id));
                if (!childAgent || childAgent.role !== 'agent') {
                    throw new Error(`Child Agent for Merchant request ${request.id} no longer exists`);
                }
                childBalanceBefore = childAgent.balance;
                childAgent.balance = Math.round((childAgent.balance + childProfitAmount) * 100) / 100;
            }
            if (masterProfitAmount > 0) {
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                           $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                    FROM users WHERE id = $5::bigint AND role IN ('master_agent', 'own_shop', 'agent')`,
                [masterProfitAmount, `merchant:${request.id}:master`, masterBalanceBefore,
                    masterProfitRecipient.balance, childAgentIsOwner
                        ? ownerAgent.parentAgentId
                        : request.agent_id]);
            }
            if (childProfitAmount > 0) {
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                           $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                    FROM users WHERE id = $5::bigint AND role = 'agent'`,
                [childProfitAmount, `merchant:${request.id}:child`, childBalanceBefore,
                    childAgent.balance, request.child_agent_id]);
            }
            settledAmount = Math.round((settledAmount + profitAmount) * 100) / 100;
            settledCount += 1;

            await client.query(`INSERT INTO fund_ledger
                (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                VALUES ($1::bigint, $2::numeric, $3::numeric, 'merchant_agent_profit',
                        'merchant_wallet_requests', $4::bigint, $5::text)`,
            [request.agent_id, -profitAmount, remainingPoolBalance, request.id,
                `Merchant ID ${request.type} profit at ${Number(request.profit_percent) || 0}%; Master Agent ${masterProfitAmount}, Child Agent ${childProfitAmount}`]);
            await client.query(`UPDATE merchant_wallet_requests
                SET profit_settled = TRUE, updated_at = CURRENT_TIMESTAMP
                WHERE id = $1::bigint AND status = 'accepted' AND profit_settled = FALSE`,
            [request.id]);
        }

        if (settledCount > 0) {
            for (const [agentId, agent] of agents) {
                if (agent.balance !== agent.originalBalance) {
                    await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                        WHERE id = $2::bigint`, [agent.balance, agentId]);
                }
            }
            await client.query(`UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = 1`, [remainingPoolBalance]);
        }

        await client.query('COMMIT');
        transactionStarted = false;
        return { settledCount, settledAmount };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Deferred Merchant ID profit settlement rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function settlePendingCorepayProfits() {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const pendingResult = await client.query(`SELECT id, agent_id, type, profit_percent, profit_amount,
                child_agent_id, child_agent_profit_amount
            FROM corepay_requests
            WHERE type IN ('deposit', 'withdraw') AND status = 'accepted'
              AND profit_settled IS NOT TRUE AND profit_amount > 0 AND refunded_at IS NULL
              AND (type = 'deposit' OR agent_wallet_transfer_applied = TRUE)
            ORDER BY created_at, id
            FOR UPDATE SKIP LOCKED`);
        if (!pendingResult.rows.length) {
            await client.query('COMMIT');
            transactionStarted = false;
            return { settledCount: 0, settledAmount: 0 };
        }

        const agentIds = [...new Set(pendingResult.rows.flatMap(request => [
            String(request.agent_id),
            ...(request.child_agent_id
                ? [String(request.child_agent_id)]
                : [])
        ]))];
        const agentsResult = await client.query(`SELECT id, balance, role FROM users
            WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`, [agentIds]);
        const agents = new Map(agentsResult.rows.map(agent => [
            String(agent.id),
            { balance: Number(agent.balance) || 0, originalBalance: Number(agent.balance) || 0, role: agent.role }
        ]));
        if (agents.size !== agentIds.length) throw new Error('An agent account for pending COREPAY deposit profit no longer exists');
        const priorSettlementResult = await client.query(`SELECT ref_id::text AS request_id,
                SUM(-amount) AS credited_amount
            FROM fund_ledger
            WHERE kind = 'corepay_agent_profit' AND ref_table = 'corepay_requests'
              AND amount < 0 AND ref_id = ANY($1::bigint[])
            GROUP BY ref_id`,
        [pendingResult.rows.map(request => request.id)]);
        const previouslyCreditedRequests = new Map(
            priorSettlementResult.rows.map(row => [String(row.request_id), Number(row.credited_amount)])
        );

        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
        const poolBalance = Number(poolResult.rows[0] && poolResult.rows[0].balance);
        if (!Number.isFinite(poolBalance)) throw new Error('The platform fund pool balance is unavailable or invalid');
        let remainingPoolBalance = poolBalance;
        let settledAmount = 0;
        let settledCount = 0;

        for (const request of pendingResult.rows) {
            const profitAmount = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
            if (profitAmount <= 0) continue;
            const childProfitAmount = Math.round((Number(request.child_agent_profit_amount) || 0) * 100) / 100;
            if (childProfitAmount < 0 || childProfitAmount > profitAmount) {
                throw new Error(`COREPAY request ${request.id} has an invalid Child Agent profit split`);
            }
            if (previouslyCreditedRequests.has(String(request.id))) {
                const ledgerAmount = Math.round(
                    (previouslyCreditedRequests.get(String(request.id)) || 0) * 100
                ) / 100;
                if (ledgerAmount !== profitAmount) {
                    throw new Error(
                        `COREPAY request ${request.id} profit ledger does not match the recorded profit amount`
                    );
                }
                await client.query(`UPDATE corepay_requests
                    SET profit_settled = TRUE, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $1::bigint AND status = 'accepted' AND profit_settled IS NOT TRUE`,
                [request.id]);
                continue;
            }

            remainingPoolBalance = Math.round((remainingPoolBalance - profitAmount) * 100) / 100;
            const masterProfitAmount = profitAmount - childProfitAmount;
            const ownerAgent = agents.get(String(request.agent_id));
            if (!ownerAgent || !['master_agent', 'own_shop', 'agent'].includes(ownerAgent.role)) {
                throw new Error(`Agent for COREPAY request ${request.id} no longer exists`);
            }
            if (ownerAgent.role === 'agent' && request.child_agent_id &&
                String(request.child_agent_id) === String(request.agent_id)) {
                const childAgent = agents.get(String(request.child_agent_id));
                if (!childAgent || childAgent.role !== 'agent') {
                    throw new Error(`Child Agent for COREPAY request ${request.id} no longer exists`);
                }
                const childBalanceBefore = childAgent.balance;
                childAgent.balance = Math.round((childAgent.balance + childProfitAmount) * 100) / 100;
                if (childProfitAmount > 0) {
                    await client.query(`INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                        SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                               $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                        FROM users WHERE id = $5::bigint AND role = 'agent'`,
                    [childProfitAmount, `corepay:${request.id}:child`, childBalanceBefore,
                        childAgent.balance, request.child_agent_id]);
                }
                const parentResult = await client.query(
                    `SELECT id, username, balance, role FROM users
                     WHERE id = (SELECT parent_agent_id FROM users WHERE id = $1::bigint)
                       AND role = 'master_agent' FOR UPDATE`,
                    [request.agent_id]
                );
                const parent = parentResult.rows[0];
                if (!parent) throw new Error(`Parent Master Agent for COREPAY request ${request.id} no longer exists`);
                const parentBalanceBefore = Number(parent.balance) || 0;
                const parentBalanceAfter = Math.round((parentBalanceBefore + masterProfitAmount) * 100) / 100;
                await client.query(
                    `UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                     WHERE id = $2::bigint AND role = 'master_agent'`,
                    [parentBalanceAfter, parent.id]
                );
                if (masterProfitAmount > 0) {
                    await client.query(`INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                        VALUES ($1::bigint, $2::text, 'agent_child_payment_profit', $3::numeric,
                                'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
                    [parent.id, parent.username, masterProfitAmount, `corepay:${request.id}:master`,
                        parentBalanceBefore, parentBalanceAfter]);
                }
            } else {
                if (ownerAgent.role === 'agent' && request.child_agent_id) {
                    throw new Error(`COREPAY request ${request.id} has a Child Agent share assigned to another agent`);
                }
                const ownerBalanceBefore = ownerAgent.balance;
                ownerAgent.balance = Math.round((ownerAgent.balance + masterProfitAmount) * 100) / 100;
                if (masterProfitAmount > 0) {
                    await client.query(`INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                        SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                               $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                        FROM users WHERE id = $5::bigint AND role IN ('master_agent', 'own_shop', 'agent')`,
                    [masterProfitAmount, `corepay:${request.id}:master`, ownerBalanceBefore,
                        ownerAgent.balance, request.agent_id]);
                }
                if (childProfitAmount > 0) {
                    const childAgent = agents.get(String(request.child_agent_id));
                    if (!childAgent || childAgent.role !== 'agent') {
                        throw new Error(`Child Agent for COREPAY request ${request.id} no longer exists`);
                    }
                    const childBalanceBefore = childAgent.balance;
                    childAgent.balance = Math.round((childAgent.balance + childProfitAmount) * 100) / 100;
                    await client.query(`INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                        SELECT id, username, 'agent_child_payment_profit', $1::numeric, 'platform_profit',
                               $2::text, $3::numeric, $4::numeric, 'completed', CURRENT_TIMESTAMP
                        FROM users WHERE id = $5::bigint AND role = 'agent'`,
                    [childProfitAmount, `corepay:${request.id}`, childBalanceBefore, childAgent.balance, request.child_agent_id]);
                }
            }
            settledAmount = Math.round((settledAmount + profitAmount) * 100) / 100;
            settledCount += 1;

            await client.query(`INSERT INTO fund_ledger
                (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                VALUES ($1::bigint, $2::numeric, $3::numeric, 'corepay_agent_profit',
                        'corepay_requests', $4::bigint, $5::text)`,
            [request.agent_id, -profitAmount, remainingPoolBalance, request.id,
                `COREPAY customer ${request.type} profit at ${Number(request.profit_percent) || 0}%; Master Agent ${masterProfitAmount}, Child Agent ${childProfitAmount}`]);
            await client.query(`UPDATE corepay_requests
                SET profit_settled = TRUE, updated_at = CURRENT_TIMESTAMP
                WHERE id = $1::bigint AND status = 'accepted' AND profit_settled IS NOT TRUE`,
            [request.id]);
        }

        if (settledCount > 0) {
            for (const [agentId, agent] of agents) {
                if (agent.balance !== agent.originalBalance) {
                    await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                        WHERE id = $2::bigint`, [agent.balance, agentId]);
                }
            }
            await client.query(`UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = 1`, [remainingPoolBalance]);
        }

        await client.query('COMMIT');
        transactionStarted = false;
        return { settledCount, settledAmount };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Deferred COREPAY profit settlement rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function getOnlineAgents(customerId = null, executor = pool) {
    await ready;
    await reconcileExpiredChildAgentShifts(executor);
    const result = await executor.query(`
        WITH ethiopia_clock AS (
            SELECT CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa' AS local_now
        )
        SELECT u.id, u.role, u.fullname, u.username, u.phone,
               CASE WHEN u.id = customer.parent_agent_id THEN TRUE ELSE FALSE END AS is_parent,
               CASE
                   WHEN u.role = 'agent' THEN (
                           p.agent_id IS NOT NULL
                           AND s.shift_account_eligible IS TRUE
                           AND
                           s.shift_enabled_date = clock.local_now::date
                           AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                               + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                               >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                                   + EXTRACT(MINUTE FROM s.shift_start)::integer
                           AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                               + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                               < EXTRACT(HOUR FROM s.shift_start)::integer * 60
                                   + EXTRACT(MINUTE FROM s.shift_start)::integer
                                   + s.shift_duration_minutes
                   )
                   WHEN u.role = 'master_agent' THEN (
                       master_availability.enabled IS TRUE
                       AND p.agent_id IS NOT NULL
                   )
                   ELSE p.agent_id IS NOT NULL
               END AS is_online,
               s.team_name,
               COUNT(r.id) AS pending_count
        FROM users u
        CROSS JOIN ethiopia_clock clock
        LEFT JOIN users customer ON customer.id = $1::bigint
        LEFT JOIN corepay_agent_presence p
          ON p.agent_id = u.id AND p.last_seen >= CURRENT_TIMESTAMP - INTERVAL '75 seconds'
        LEFT JOIN master_agent_corepay_availability master_availability
          ON master_availability.agent_id = u.id
        LEFT JOIN agent_corepay_shift_settings s ON s.agent_id = u.id
        LEFT JOIN corepay_requests r ON r.agent_id = u.id AND r.status = 'pending'
        WHERE u.role IN ('master_agent', 'own_shop', 'agent')
          AND COALESCE(u.status, 'active') = 'active'
          AND COALESCE(u.corepay_visible, TRUE) = TRUE
          AND (
              (
                  u.role = 'agent'
                  AND s.agent_id IS NOT NULL
                  AND s.shift_enabled_date = clock.local_now::date
                  AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                      + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                      >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                  AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                      + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                      < EXTRACT(HOUR FROM s.shift_start)::integer * 60
                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                          + s.shift_duration_minutes
                  AND s.shift_account_eligible IS TRUE
                  AND p.agent_id IS NOT NULL
                  AND EXISTS (
                      SELECT 1 FROM agent_corepay_payment_accounts a WHERE a.agent_id = u.id
                  )
              )
              OR (
                  u.role IN ('master_agent', 'own_shop')
                  AND EXISTS (
                      SELECT 1 FROM agent_corepay_payment_accounts a WHERE a.agent_id = u.id
                  )
              )
          )
        GROUP BY u.id, u.role, u.fullname, u.username, u.phone,
                 customer.parent_agent_id, p.agent_id, s.team_name,
                 s.shift_enabled_date, s.shift_start, s.shift_duration_minutes,
                 s.shift_account_eligible,
                 master_availability.enabled, clock.local_now
        ORDER BY is_parent DESC, is_online DESC, pending_count ASC, u.id ASC
    `, [customerId || null]);
    return result.rows;
}

async function listCorepayRecipientPaymentAccounts(agentId, executor = pool) {
    await ready;
    const result = await executor.query(
        `SELECT id, provider, bank_name, account_holder, account_number
         FROM agent_corepay_payment_accounts
         WHERE agent_id = $1
         ORDER BY created_at, id`,
        [agentId]
    );
    return result.rows;
}

async function reconcileExpiredChildAgentShifts(executor = pool, agentId = null) {
    await executor.query(`
        WITH ethiopia_clock AS (
            SELECT CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa' AS local_now
        ),
        expired AS (
            SELECT s.agent_id
            FROM agent_corepay_shift_settings s
            CROSS JOIN ethiopia_clock clock
            WHERE s.shift_enabled_date = clock.local_now::date
              AND ($1::bigint IS NULL OR s.agent_id = $1::bigint)
              AND NOT (
                  EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                      + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                      >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                  AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                      + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                      < EXTRACT(HOUR FROM s.shift_start)::integer * 60
                          + EXTRACT(MINUTE FROM s.shift_start)::integer
                          + s.shift_duration_minutes
              )
        ),
        updated AS (
            UPDATE agent_corepay_shift_settings s
            SET shift_enabled_date = NULL,
                updated_at = CURRENT_TIMESTAMP
            FROM expired
            WHERE s.agent_id = expired.agent_id
            RETURNING s.agent_id
        )
        DELETE FROM corepay_agent_presence p
        WHERE p.agent_id IN (SELECT agent_id FROM updated)
    `, [agentId]);
}

async function getChildAgentShiftState(agentId, executor = pool) {
    await ready;
    await reconcileExpiredChildAgentShifts(executor, agentId);
    const result = await executor.query(`
        WITH ethiopia_clock AS (
            SELECT CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa' AS local_now
        )
        SELECT s.agent_id, s.master_agent_id, s.team_name,
               TO_CHAR(s.shift_start, 'HH24:MI') AS shift_start,
               ROUND(s.shift_duration_minutes::numeric / 60, 2) AS shift_duration_hours,
               s.shift_duration_minutes,
               CASE
                   WHEN EXTRACT(HOUR FROM s.shift_start)::integer * 60
                        + EXTRACT(MINUTE FROM s.shift_start)::integer
                        + s.shift_duration_minutes = 1440 THEN '24:00'
                   ELSE TO_CHAR(s.shift_start + s.shift_duration_minutes * INTERVAL '1 minute', 'HH24:MI')
               END AS shift_end,
               s.shift_enabled_date = clock.local_now::date AS shift_enabled_today,
               s.shift_account_eligible,
               EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                   + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                   >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                       + EXTRACT(MINUTE FROM s.shift_start)::integer
                       + s.shift_duration_minutes AS shift_completed,
               EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                   + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                   >= EXTRACT(HOUR FROM s.shift_start)::integer * 60
                       + EXTRACT(MINUTE FROM s.shift_start)::integer
               AND EXTRACT(HOUR FROM clock.local_now::time)::integer * 60
                   + EXTRACT(MINUTE FROM clock.local_now::time)::integer
                   < EXTRACT(HOUR FROM s.shift_start)::integer * 60
                       + EXTRACT(MINUTE FROM s.shift_start)::integer
                       + s.shift_duration_minutes AS shift_window_open,
               EXISTS (
                   SELECT 1 FROM agent_corepay_payment_accounts a
                   WHERE a.agent_id = s.agent_id
               ) AS corepay_account_ready,
               p.agent_id IS NOT NULL AS presence_online
        FROM agent_corepay_shift_settings s
        CROSS JOIN ethiopia_clock clock
        LEFT JOIN corepay_agent_presence p
          ON p.agent_id = s.agent_id
         AND p.last_seen >= CURRENT_TIMESTAMP - INTERVAL '75 seconds'
        WHERE s.agent_id = $1
    `, [agentId]);
    const shift = result.rows[0];
    if (!shift) return null;
    shift.payout_account_ready = shift.corepay_account_ready;
    shift.shift_is_active = shift.shift_account_eligible === true &&
        shift.shift_enabled_today === true &&
        shift.shift_window_open === true;
    shift.shift_is_online = shift.shift_is_active &&
        shift.corepay_account_ready === true &&
        shift.presence_online === true;
    return shift;
}

async function getMasterAgentCorepayAvailability(agentId, executor = pool) {
    await ready;
    const result = await executor.query(`
        SELECT COALESCE(availability.enabled, FALSE) AS manual_enabled,
               EXISTS (
                   SELECT 1 FROM agent_corepay_payment_accounts
                   WHERE agent_id = u.id
               ) AS corepay_account_ready,
               COALESCE(availability.enabled, FALSE) AND EXISTS (
                   SELECT 1 FROM corepay_agent_presence
                   WHERE agent_id = u.id
                     AND last_seen >= CURRENT_TIMESTAMP - INTERVAL '75 seconds'
               ) AS presence_online
        FROM users u
        LEFT JOIN master_agent_corepay_availability availability
          ON availability.agent_id = u.id
        WHERE u.id = $1::bigint
          AND u.role = 'master_agent'
          AND COALESCE(u.status, 'active') = 'active'
    `, [agentId]);
    return result.rows[0] || null;
}

async function setMasterAgentCorepayAvailability(agentId, online) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const owner = await client.query(`
            SELECT EXISTS (
                       SELECT 1 FROM agent_corepay_payment_accounts
                       WHERE agent_id = $1::bigint
                   ) AS corepay_account_ready
            FROM users
            WHERE id = $1::bigint
              AND role = 'master_agent'
              AND COALESCE(status, 'active') = 'active'
            FOR UPDATE
        `, [agentId]);
        if (!owner.rows[0]) {
            await client.query('ROLLBACK');
            transactionStarted = false;
            return null;
        }
        if (online && !owner.rows[0].corepay_account_ready) {
            const error = new Error('Add a COREPAY bank or wallet account before turning your availability on.');
            error.code = 'MASTER_COREPAY_ACCOUNT_REQUIRED';
            throw error;
        }
        await client.query(`
            INSERT INTO master_agent_corepay_availability (agent_id, enabled)
            VALUES ($1::bigint, $2::boolean)
            ON CONFLICT(agent_id) DO UPDATE
            SET enabled = EXCLUDED.enabled, updated_at = CURRENT_TIMESTAMP
        `, [agentId, online]);
        if (online) {
            await client.query(`
                INSERT INTO corepay_agent_presence (agent_id, last_seen)
                VALUES ($1::bigint, CURRENT_TIMESTAMP)
                ON CONFLICT(agent_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP
            `, [agentId]);
        } else {
            await client.query(
                'DELETE FROM corepay_agent_presence WHERE agent_id = $1::bigint',
                [agentId]
            );
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return getMasterAgentCorepayAvailability(agentId);
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Master Agent COREPAY availability rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function heartbeatMasterAgentCorepayAvailability(agentId) {
    await ready;
    await pool.query(`
        UPDATE corepay_agent_presence
        SET last_seen = CURRENT_TIMESTAMP
        WHERE agent_id = $1::bigint
          AND EXISTS (
              SELECT 1 FROM master_agent_corepay_availability
              WHERE agent_id = $1::bigint AND enabled = TRUE
          )
          AND EXISTS (
              SELECT 1 FROM agent_corepay_payment_accounts
              WHERE agent_id = $1::bigint
          )
    `, [agentId]);
    return getMasterAgentCorepayAvailability(agentId);
}

async function listChildAgentTeamSettings(masterAgentId) {
    await ready;
    const result = await pool.query(`
        SELECT u.id, u.fullname, u.username, u.phone, u.balance, u.status, u.merchant_id, u.created_at,
               s.team_name, TO_CHAR(s.shift_start, 'HH24:MI') AS shift_start,
               ROUND(s.shift_duration_minutes::numeric / 60, 2) AS shift_duration_hours,
               s.shift_duration_minutes, s.shift_enabled_date, s.shift_account_eligible,
               s.shift_group_number
        FROM users u
        LEFT JOIN agent_corepay_shift_settings s ON s.agent_id = u.id
        WHERE u.parent_agent_id = $1::bigint AND u.role = 'agent'
        ORDER BY u.created_at ASC, u.id ASC
    `, [masterAgentId]);
    const accountResult = result.rows.length
        ? await pool.query(
            `SELECT id, agent_id, provider, bank_name, account_holder, account_number
             FROM agent_corepay_payment_accounts
             WHERE agent_id = ANY($1::bigint[])
             ORDER BY agent_id, created_at, id`,
            [result.rows.map(row => row.id)]
        )
        : { rows: [] };
    const accountsByAgent = new Map();
    accountResult.rows.forEach(account => {
        const key = String(account.agent_id);
        const accounts = accountsByAgent.get(key) || [];
        accounts.push({
            id: account.id,
            provider: account.provider,
            bank_name: account.bank_name,
            account_holder: account.account_holder,
            account_number: account.account_number
        });
        accountsByAgent.set(key, accounts);
    });
    return Promise.all(result.rows.map(async (row, index) => {
        const paymentAccounts = accountsByAgent.get(String(row.id)) || [];
        const shift = row.shift_account_eligible === true && row.team_name
            ? await getChildAgentShiftState(row.id)
            : null;
        const corepayAccount = paymentAccounts[0] || null;
        const shiftAccountEligible = paymentAccounts.length > 0 && row.shift_account_eligible === true;
        return {
            id: row.id,
            fullname: row.fullname,
            username: row.username,
            phone: row.phone,
            balance: row.balance,
            status: row.status,
            merchant_id: row.merchant_id,
            created_at: row.created_at,
            team_name: row.team_name || `Team ${index + 1}`,
            corepay_account: corepayAccount,
            corepay_accounts: paymentAccounts,
            corepay_account_ready: paymentAccounts.length > 0,
            shift_account_eligible: shiftAccountEligible,
            shift_group_number: row.shift_group_number == null ? null : Number(row.shift_group_number),
            shift
        };
    }));
}

async function updateChildAgentShiftSettings(masterAgentId, agentId, settings) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query('SELECT pg_advisory_xact_lock(724192681::bigint)');
        const childResult = await client.query(`
            SELECT child.id,
                   EXISTS (
                       SELECT 1 FROM agent_corepay_payment_accounts account
                       WHERE account.agent_id = child.id
                   ) AS corepay_account_ready
            FROM users child
            WHERE child.id = $2::bigint
              AND child.parent_agent_id = $1::bigint
              AND child.role = 'agent'
            FOR UPDATE OF child
        `, [masterAgentId, agentId]);
        if (!childResult.rows[0]) {
            await client.query('COMMIT');
            transactionStarted = false;
            return null;
        }
        if (!childResult.rows[0].corepay_account_ready) {
            const error = new Error('Add a COREPAY bank or wallet account before assigning shift hours.');
            error.code = 'CHILD_SHIFT_ACCOUNT_REQUIRED';
            throw error;
        }
        const result = await client.query(`
            INSERT INTO agent_corepay_shift_settings
                (agent_id, master_agent_id, team_name, shift_start, shift_duration_minutes,
                 shift_enabled_date, shift_account_eligible)
            SELECT child.id, child.parent_agent_id, $3, $4::time, $5, NULL, TRUE
            FROM users child
            WHERE child.id = $2::bigint AND child.parent_agent_id = $1::bigint AND child.role = 'agent'
              AND EXISTS (
                  SELECT 1 FROM agent_corepay_payment_accounts account
                  WHERE account.agent_id = child.id
              )
            ON CONFLICT (agent_id) DO UPDATE
            SET master_agent_id = EXCLUDED.master_agent_id,
                team_name = EXCLUDED.team_name,
                shift_start = EXCLUDED.shift_start,
                shift_duration_minutes = EXCLUDED.shift_duration_minutes,
                shift_enabled_date = NULL,
                shift_account_eligible = TRUE,
                updated_at = CURRENT_TIMESTAMP
            RETURNING agent_id, team_name
        `, [masterAgentId, agentId, settings.teamName, settings.shiftStart, settings.durationMinutes]);
        if (!result.rows[0]) {
            const error = new Error('Add a COREPAY bank or wallet account before assigning shift hours.');
            error.code = 'CHILD_SHIFT_ACCOUNT_REQUIRED';
            throw error;
        }
        await client.query(
            'DELETE FROM corepay_agent_presence WHERE agent_id = $1::bigint',
            [agentId]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return result.rows[0] || null;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Child-agent shift update rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function balanceChildAgentShifts(masterAgentId) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query('SELECT pg_advisory_xact_lock(724192681::bigint)');
        const result = await client.query(`
            SELECT child.id, settings.team_name,
                   EXISTS (
                       SELECT 1 FROM agent_corepay_payment_accounts account
                       WHERE account.agent_id = child.id
                   ) AS corepay_account_ready
            FROM users child
            LEFT JOIN agent_corepay_shift_settings settings ON settings.agent_id = child.id
            WHERE child.parent_agent_id = $1::bigint AND child.role = 'agent'
            ORDER BY child.created_at ASC, child.id ASC
            FOR UPDATE OF child
        `, [masterAgentId]);
        const eligibleChildren = getCorepayEligibleChildAgents(result.rows);
        const shifts = buildBalancedChildAgentShifts(eligibleChildren.length);
        const usedTeamNames = new Set(
            result.rows
                .map(row => row.team_name)
                .filter(Boolean)
                .map(teamName => String(teamName).toLowerCase())
        );
        result.rows.forEach((child, index) => {
            if (!child.corepay_account_ready && !child.team_name) {
                usedTeamNames.add(`team ${index + 1}`.toLowerCase());
            }
        });
        const childIds = result.rows.map(child => child.id);
        let eligibleIndex = 0;

        for (let index = 0; index < result.rows.length; index += 1) {
            const child = result.rows[index];
            if (!child.corepay_account_ready) {
                await client.query(`
                    UPDATE agent_corepay_shift_settings
                    SET shift_enabled_date = NULL,
                        shift_account_eligible = FALSE,
                        shift_group_number = NULL,
                        updated_at = CURRENT_TIMESTAMP
                    WHERE agent_id = $1::bigint
                `, [child.id]);
                continue;
            }

            const shift = shifts[eligibleIndex];
            eligibleIndex += 1;
            let teamName = child.team_name;
            if (!teamName) {
                let teamNumber = index + 1;
                teamName = `Team ${teamNumber}`;
                while (usedTeamNames.has(teamName.toLowerCase())) {
                    teamNumber += 1;
                    teamName = `Team ${teamNumber}`;
                }
                usedTeamNames.add(teamName.toLowerCase());
            }
            await client.query(`
                INSERT INTO agent_corepay_shift_settings
                    (agent_id, master_agent_id, team_name, shift_start, shift_duration_minutes,
                     shift_enabled_date, shift_account_eligible, shift_group_number)
                VALUES ($1::bigint, $2::bigint, $3, $4::time, $5, NULL, TRUE, $6)
                ON CONFLICT (agent_id) DO UPDATE
                SET master_agent_id = EXCLUDED.master_agent_id,
                    team_name = EXCLUDED.team_name,
                    shift_start = EXCLUDED.shift_start,
                    shift_duration_minutes = EXCLUDED.shift_duration_minutes,
                    shift_enabled_date = NULL,
                    shift_account_eligible = TRUE,
                    shift_group_number = EXCLUDED.shift_group_number,
                    updated_at = CURRENT_TIMESTAMP
            `, [
                child.id, masterAgentId, teamName, shift.shiftStart,
                shift.durationMinutes, shift.groupNumber
            ]);
        }
        if (childIds.length) {
            await client.query(
                'DELETE FROM corepay_agent_presence WHERE agent_id = ANY($1::bigint[])',
                [childIds]
            );
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return eligibleChildren.length;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Child-agent shift balancing rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function setChildAgentShiftEnabled(agentId, enabled) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query('SELECT pg_advisory_xact_lock(724192681::bigint)');
        const shift = await getChildAgentShiftState(agentId, client);
        if (!shift) {
            const error = new Error('Your Master Agent has not set your work shift yet.');
            error.code = 'CHILD_SHIFT_NOT_CONFIGURED';
            throw error;
        }
        if (enabled && !shift.corepay_account_ready) {
            const error = new Error('Add your COREPAY bank or wallet account in Tracking Live before turning your shift on.');
            error.code = 'CHILD_SHIFT_ACCOUNT_REQUIRED';
            throw error;
        }
        if (enabled && shift.shift_account_eligible !== true) {
            const error = new Error('Your Master Agent must balance shifts after your COREPAY account is saved.');
            error.code = 'CHILD_SHIFT_NEEDS_BALANCE';
            throw error;
        }
        if (enabled && !shift.shift_window_open) {
            const error = new Error(
                `Your scheduled shift is ${ChildAgentShiftTimeFormat.formatShiftWindow(shift.shift_start, shift.shift_end)} Ethiopia time. You can turn it on only during that window.`
            );
            error.code = 'CHILD_SHIFT_OUTSIDE_WINDOW';
            throw error;
        }
        await client.query(`
            UPDATE agent_corepay_shift_settings
            SET shift_enabled_date = CASE
                    WHEN $2::boolean
                        THEN (CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')::date
                    ELSE NULL
                END,
                updated_at = CURRENT_TIMESTAMP
            WHERE agent_id = $1::bigint
        `, [agentId, enabled]);
        if (enabled) {
            await client.query(`
                INSERT INTO corepay_agent_presence (agent_id, last_seen)
                VALUES ($1::bigint, CURRENT_TIMESTAMP)
                ON CONFLICT(agent_id) DO UPDATE SET last_seen = CURRENT_TIMESTAMP
            `, [agentId]);
        } else {
            await client.query(
                'DELETE FROM corepay_agent_presence WHERE agent_id = $1::bigint',
                [agentId]
            );
        }
        const updatedShift = await getChildAgentShiftState(agentId, client);
        await client.query('COMMIT');
        transactionStarted = false;
        return updatedShift;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Child-agent shift update rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

function parseJsonSnapshot(value) {
    return typeof value === 'string' ? JSON.parse(value) : value;
}

function assignmentSnapshot(row) {
    return {
        token: row.token,
        recipient: parseJsonSnapshot(row.recipient_snapshot),
        paymentAccounts: parseJsonSnapshot(row.payment_accounts_snapshot),
        expiresAt: row.expires_at
    };
}

async function getCorepayAssignment(token, userId) {
    await ready;
    const result = await pool.query(`
        SELECT token, agent_id, recipient_rule, recipient_snapshot,
               payment_accounts_snapshot, expires_at
        FROM corepay_assignment_reservations
        WHERE token = $1 AND user_id = $2::bigint
          AND consumed_request_id IS NULL AND expires_at > CURRENT_TIMESTAMP
        LIMIT 1
    `, [token, userId]);
    return result.rows[0] ? assignmentSnapshot(result.rows[0]) : null;
}

async function createCorepayAssignment(
    userId,
    recipientRule = 'all',
    paymentOption = null,
    selectedOwnShopId = null
) {
    await ready;
    const safeRecipientRule = recipientRule === 'online-own-shop' ? 'online-own-shop' : 'all';
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query('SELECT pg_advisory_xact_lock(724192681::bigint)');
        await client.query(`
            DELETE FROM corepay_assignment_reservations
            WHERE expires_at <= CURRENT_TIMESTAMP - INTERVAL '1 day'
               OR consumed_at <= CURRENT_TIMESTAMP - INTERVAL '1 day'
        `);

        const existing = await client.query(`
            SELECT token, agent_id, recipient_rule, recipient_snapshot,
                   payment_accounts_snapshot, expires_at
            FROM corepay_assignment_reservations
            WHERE user_id = $1::bigint AND recipient_rule = $2
              AND consumed_request_id IS NULL AND expires_at > CURRENT_TIMESTAMP
            ORDER BY created_at DESC
            LIMIT 1
            FOR UPDATE
        `, [userId, safeRecipientRule]);
        if (existing.rows[0]) {
            let snapshotIsCurrent = false;
            let savedAssignment = null;
            if (!paymentOption) {
                const currentCandidates = await getOnlineAgents(userId, client);
                const preferredCurrentCandidates = prioritizeAvailableCorepayRecipients(
                    currentCandidates.filter(candidate => candidate.is_online === true),
                    safeRecipientRule
                );
                const currentRecipient = preferredCurrentCandidates.find(candidate =>
                    String(candidate.id) === String(existing.rows[0].agent_id)
                );
                const currentAccounts = currentRecipient
                    ? await listCorepayRecipientPaymentAccounts(
                        currentRecipient.id,
                        client
                    )
                    : [];
                savedAssignment = assignmentSnapshot(existing.rows[0]);
                snapshotIsCurrent = currentRecipient &&
                    savedAssignment.paymentAccounts.length > 0 &&
                    savedAssignment.paymentAccounts.every(snapshot => currentAccounts.some(account =>
                        String(account.id) === String(snapshot.id) &&
                        ['provider', 'bank_name', 'account_holder', 'account_number'].every(field =>
                            String(account[field] || '') === String(snapshot[field] || '')
                        )
                    ));
            }
            if (snapshotIsCurrent) {
                await client.query('COMMIT');
                transactionStarted = false;
                return savedAssignment;
            }
            await client.query(`
                UPDATE corepay_assignment_reservations
                SET expires_at = CURRENT_TIMESTAMP
                WHERE token = $1
            `, [existing.rows[0].token]);
        }

        const clockResult = await client.query(`
            SELECT
                date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')
                    AT TIME ZONE 'Africa/Addis_Ababa' AS day_start,
                (date_trunc('day', CURRENT_TIMESTAMP AT TIME ZONE 'Africa/Addis_Ababa')
                    + INTERVAL '1 day') AT TIME ZONE 'Africa/Addis_Ababa' AS day_end
        `);
        const dayStart = clockResult.rows[0].day_start;
        const dayEnd = clockResult.rows[0].day_end;
        const candidates = await getOnlineAgents(userId, client);
        const hasOnlineAgent = safeRecipientRule !== 'online-own-shop' &&
            candidates.some(candidate =>
                candidate.role !== 'own_shop' && candidate.is_online === true
            );
        let recipients;
        if (selectedOwnShopId !== null) {
            const selectedOwnShop = candidates.find(candidate =>
                candidate.role === 'own_shop' &&
                String(candidate.id) === String(selectedOwnShopId)
            );
            const selectedOwnShopWithAccounts = selectedOwnShop && !hasOnlineAgent
                ? [{
                    ...selectedOwnShop,
                    paymentAccounts: await listCorepayRecipientPaymentAccounts(
                        selectedOwnShop.id,
                        client
                    )
                }]
                : [];
            recipients = prioritizeAvailableCorepayRecipients(
                CorepayPaymentOptions.filterRecipientsByOption(
                    selectedOwnShopWithAccounts,
                    paymentOption
                ),
                safeRecipientRule
            );
        } else {
            const eligible = candidates.filter(candidate => candidate.is_online === true);
            const withAccounts = await Promise.all(eligible.map(async candidate => ({
                ...candidate,
                paymentAccounts: await listCorepayRecipientPaymentAccounts(
                    candidate.id,
                    client
                )
            })));
            recipients = prioritizeAvailableCorepayRecipients(
                CorepayPaymentOptions.filterRecipientsByOption(withAccounts, paymentOption),
                safeRecipientRule
            );
            if (!recipients.length && paymentOption && !hasOnlineAgent) {
                const offlineOwnShops = await Promise.all(candidates
                    .filter(candidate => candidate.role === 'own_shop' && candidate.is_online !== true)
                    .map(async candidate => ({
                        ...candidate,
                        paymentAccounts: await listCorepayRecipientPaymentAccounts(
                            candidate.id,
                            client
                        )
                    })));
                recipients = prioritizeAvailableCorepayRecipients(
                    CorepayPaymentOptions.filterRecipientsByOption(offlineOwnShops, paymentOption),
                    safeRecipientRule
                );
            }
        }
        if (!recipients.length) {
            await client.query('COMMIT');
            transactionStarted = false;
            return null;
        }

        const requestCounts = await client.query(`
                SELECT agent_id, COUNT(*)::integer AS total
                FROM corepay_requests
                WHERE created_at >= $1 AND created_at < $2
                GROUP BY agent_id
            `, [dayStart, dayEnd]);
        const reservationCounts = await client.query(`
                SELECT agent_id, COUNT(*)::integer AS total
                FROM corepay_assignment_reservations
                WHERE consumed_request_id IS NULL AND expires_at > CURRENT_TIMESTAMP
                  AND created_at >= $1 AND created_at < $2
                GROUP BY agent_id
            `, [dayStart, dayEnd]);
        const parentResult = await client.query(
            'SELECT parent_agent_id FROM users WHERE id = $1::bigint',
            [userId]
        );
        const requestsByAgent = new Map(requestCounts.rows.map(row => [
            String(row.agent_id),
            Number(row.total)
        ]));
        const reservationsByAgent = new Map(reservationCounts.rows.map(row => [
            String(row.agent_id),
            Number(row.total)
        ]));
        const creatorId = parentResult.rows[0] && parentResult.rows[0].parent_agent_id;
        const recipient = selectCorepayRecipient(
            recipients,
            requestsByAgent,
            reservationsByAgent,
            creatorId
        );
        if (!recipient) {
            await client.query('COMMIT');
            transactionStarted = false;
            return null;
        }
        const recipientSnapshot = {
            id: recipient.id,
            role: recipient.role,
            fullname: recipient.fullname,
            username: recipient.username,
            phone: recipient.phone,
            team_name: recipient.team_name || '',
            is_parent: String(recipient.id) === String(creatorId),
            is_online: recipient.is_online === true
        };
        const token = crypto.randomBytes(32).toString('hex');
        const reservationResult = await client.query(`
            INSERT INTO corepay_assignment_reservations (
                token, user_id, agent_id, recipient_rule,
                recipient_snapshot, payment_accounts_snapshot, expires_at
            ) VALUES (
                $1, $2::bigint, $3::bigint, $4, $5::jsonb, $6::jsonb,
                CURRENT_TIMESTAMP + INTERVAL '30 minutes'
            )
            RETURNING expires_at
        `, [
            token,
            userId,
            recipient.id,
            safeRecipientRule,
            JSON.stringify(recipientSnapshot),
            JSON.stringify(recipient.paymentAccounts)
        ]);
        await client.query('COMMIT');
        transactionStarted = false;
        return {
            token,
            recipient: recipientSnapshot,
            paymentAccounts: recipient.paymentAccounts,
            expiresAt: reservationResult.rows[0].expires_at
        };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY assignment rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function listAgentCorepayPaymentAccounts(agentId) {
    await ready;
    return all(
        `SELECT id, provider, bank_name, account_holder, account_number
         FROM agent_corepay_payment_accounts
        WHERE agent_id = $1::bigint ORDER BY created_at, id`,
        [agentId]
    );
}

async function getAgentCorepayPaymentAccount(id, agentId) {
    await ready;
    return one(
        `SELECT id, provider, bank_name, account_holder, account_number
         FROM agent_corepay_payment_accounts
         WHERE id = $1 AND agent_id = $2`,
        [id, agentId]
    );
}

async function createAgentCorepayPaymentAccount(input) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const ownerResult = await client.query(
            'SELECT role FROM users WHERE id = $1::bigint FOR UPDATE',
            [input.agentId]
        );
        const owner = ownerResult.rows[0];
        if (!owner) throw Object.assign(new Error('Agent account not found'), { status: 404 });

        const inserted = await client.query(
            `INSERT INTO agent_corepay_payment_accounts
             (agent_id, provider, bank_name, account_holder, account_number)
             VALUES ($1::bigint, $2::text, $3::text, $4::text, $5::text)
             ON CONFLICT (agent_id, provider, bank_name, account_holder, account_number) DO NOTHING
             RETURNING id, provider, bank_name, account_holder, account_number`,
            [input.agentId, input.provider, input.bankName || '', input.accountHolder, input.accountNumber]
        );
        let account = inserted.rows[0];
        if (!account) {
            const existingResult = await client.query(`SELECT id, provider, bank_name, account_holder, account_number
                FROM agent_corepay_payment_accounts
                WHERE agent_id = $1::bigint AND provider = $2::text AND bank_name = $3::text
                  AND account_holder = $4::text AND account_number = $5::text`,
            [input.agentId, input.provider, input.bankName || '', input.accountHolder, input.accountNumber]);
            account = existingResult.rows[0];
        }
        if (!account) throw new Error('Could not save COREPAY payment account');
        if (owner.role === 'agent') {
            await client.query(`
                UPDATE agent_corepay_shift_settings
                SET shift_account_eligible = TRUE, updated_at = CURRENT_TIMESTAMP
                WHERE agent_id = $1::bigint
            `, [input.agentId]);
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return { account, created: Boolean(inserted.rows[0]) };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY payment-account creation rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function updateAgentCorepayPaymentAccount(id, agentId, input) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const ownerResult = await client.query(
            'SELECT role FROM users WHERE id = $1::bigint FOR UPDATE',
            [agentId]
        );
        if (!ownerResult.rows[0]) throw Object.assign(new Error('Agent account not found'), { status: 404 });
        const accountResult = await client.query(`SELECT id
            FROM agent_corepay_payment_accounts
            WHERE id = $1::integer AND agent_id = $2::bigint
            FOR UPDATE`, [id, agentId]);
        if (!accountResult.rows[0]) {
            throw Object.assign(new Error('COREPAY payment account not found'), { status: 404 });
        }
        const updated = await client.query(`UPDATE agent_corepay_payment_accounts
            SET provider = $1::text, bank_name = $2::text,
                account_holder = $3::text, account_number = $4::text
            WHERE id = $5::integer AND agent_id = $6::bigint
            RETURNING id, provider, bank_name, account_holder, account_number`,
        [input.provider, input.bankName || '', input.accountHolder, input.accountNumber, id, agentId]);
        await client.query('COMMIT');
        transactionStarted = false;
        return updated.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY payment-account update rollback failed:', rollbackError.message);
            }
        }
        if (error.code === '23505') {
            throw Object.assign(new Error('A COREPAY payment account with these details is already saved'), {
                status: 409,
                code: error.code
            });
        }
        throw error;
    } finally {
        client.release();
    }
}

async function deleteAgentCorepayPaymentAccount(id, agentId) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const result = await client.query(
            'DELETE FROM agent_corepay_payment_accounts WHERE id = $1 AND agent_id = $2',
            [id, agentId]
        );
        if (result.rowCount === 1) {
            await client.query(`
                UPDATE agent_corepay_shift_settings
                SET shift_enabled_date = NULL,
                    shift_account_eligible = FALSE,
                    shift_group_number = NULL,
                    updated_at = CURRENT_TIMESTAMP
                WHERE agent_id = $1::bigint
                  AND NOT EXISTS (
                      SELECT 1 FROM agent_corepay_payment_accounts
                      WHERE agent_id = $1::bigint
                  )
            `, [agentId]);
            await client.query(`
                UPDATE master_agent_corepay_availability
                SET enabled = FALSE, updated_at = CURRENT_TIMESTAMP
                WHERE agent_id = $1::bigint
                  AND NOT EXISTS (
                      SELECT 1 FROM agent_corepay_payment_accounts
                      WHERE agent_id = $1::bigint
                  )
            `, [agentId]);
            await client.query(`
                DELETE FROM corepay_agent_presence
                WHERE agent_id = $1::bigint
                  AND NOT EXISTS (
                      SELECT 1 FROM agent_corepay_payment_accounts
                      WHERE agent_id = $1::bigint
                  )
            `, [agentId]);
        }
        await client.query('COMMIT');
        transactionStarted = false;
        return result.rowCount === 1;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY payment-account delete rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function isAgentOnline(agentId) {
    await ready;
    const result = await one(
        `SELECT 1 AS online
         FROM corepay_agent_presence p
         JOIN users u ON u.id = p.agent_id
         WHERE p.agent_id = $1
           AND p.last_seen >= NOW() - INTERVAL '75 seconds'
           AND COALESCE(u.corepay_visible, TRUE) = TRUE`,
        [agentId]
    );
    return Boolean(result);
}

function buildRequestFilter({ agentId, from, to, type = '', status = '', search = '', includeRefunded = false } = {}) {
    const conditions = [];
    const params = [];
    const add = (expression, value) => {
        params.push(value);
        conditions.push(`${expression} $${params.length}`);
    };
    if (agentId) add('r.agent_id =', agentId);
    if (from) add('r.created_at >=', from);
    if (to) add('r.created_at <', to);
    if (type === 'deposit' || type === 'withdraw') add('r.type =', type);
    if (status === 'rejected' && includeRefunded) conditions.push("(r.status = 'rejected' OR r.refunded_at IS NOT NULL)");
    else if (status === 'accepted' && includeRefunded) conditions.push("r.status = 'accepted' AND r.refunded_at IS NULL");
    else if (['pending', 'accepted', 'rejected'].includes(status)) add('r.status =', status);
    if (search) {
        const pattern = `%${search}%`;
        conditions.push(`(
            u.username ILIKE $${params.length + 1}
            OR COALESCE(u.fullname, '') ILIKE $${params.length + 2}
            OR COALESCE(u.phone, '') ILIKE $${params.length + 3}
            OR COALESCE(r.transaction_id, '') ILIKE $${params.length + 4}
            OR COALESCE(r.recipient_account, '') ILIKE $${params.length + 5}
            OR COALESCE(r.bank_name, '') ILIKE $${params.length + 6}
            OR COALESCE(r.account_number, '') ILIKE $${params.length + 7}
            OR COALESCE(r.account_holder, '') ILIKE $${params.length + 8}
        )`);
        params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }
    return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
}

async function listRequests(options = {}) {
    await ready;
    const filter = buildRequestFilter(options);
    const limit = Number.isSafeInteger(options.limit) && options.limit > 0 ? Math.min(options.limit, 500) : 200;
    const offset = Number.isSafeInteger(options.offset) && options.offset >= 0 ? options.offset : 0;
    return all(
        `SELECT r.*, r.profit_amount - COALESCE(r.child_agent_profit_amount, 0) AS master_profit_amount,
                CASE WHEN a.role = 'agent' AND r.child_agent_id = a.id
                    THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END AS agent_profit_amount,
                CASE WHEN COALESCE(r.profit_amount, 0) > 0
                    THEN ROUND(COALESCE(r.child_agent_profit_amount, 0)::numeric * 100 /
                        r.profit_amount::numeric, 2)
                    ELSE 0
                END AS child_agent_share_percent,
                u.username AS customer_username, u.fullname AS customer_full_name, u.phone AS customer_phone,
                a.username AS agent_username, a.fullname AS agent_full_name, a.phone AS agent_phone,
                CASE WHEN r.receipt_data IS NULL THEN FALSE ELSE TRUE END AS has_receipt
         FROM corepay_requests r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN users a ON a.id = r.agent_id
         ${filter.where}
         ORDER BY r.created_at DESC
         LIMIT $${filter.params.length + 1} OFFSET $${filter.params.length + 2}`,
        [...filter.params, limit, offset]
    );
}

async function countRequests(filters = {}) {
    await ready;
    const filter = buildRequestFilter(filters);
    const result = await one(
        `SELECT COUNT(*)::int AS count
         FROM corepay_requests r
         LEFT JOIN users u ON u.id = r.user_id
         ${filter.where}`,
        filter.params
    );
    return Number(result?.count || 0);
}

async function listCustomerRequests(userId, options = {}) {
    await ready;
    const safeLimit = Number.isFinite(Number(options.limit)) ? Math.min(Math.max(Number(options.limit), 1), 50) : 10;
    const safePage = Number.isFinite(Number(options.page)) ? Math.max(Number(options.page), 1) : 1;
    const totalResult = await one('SELECT COUNT(*)::int AS count FROM corepay_requests WHERE user_id = $1', [userId]);
    const total = Number(totalResult.count);
    const totalPages = Math.max(1, Math.ceil(total / safeLimit));
    const page = Math.min(safePage, totalPages);
    const offset = (page - 1) * safeLimit;
    const requests = await all(
        `SELECT r.*, CASE WHEN r.receipt_data IS NULL THEN FALSE ELSE TRUE END AS has_receipt
         FROM corepay_requests r
         WHERE r.user_id = $1
         ORDER BY r.created_at DESC LIMIT $2 OFFSET $3`,
        [userId, safeLimit, offset]
    );
    return { requests, total, page, totalPages, limit: safeLimit };
}

async function insertCorepayRequest(executor, input) {
    const split = await getChildAgentPaymentProfitSplit(
        input.userId, input.agentId, input.type, input.profitAmount || 0, executor
    );
    const result = await executor.query(
        `INSERT INTO corepay_requests (
            user_id, agent_id, cashier_id, type, amount, method, recipient_account,
            transaction_id, payment_message, receipt_mime, receipt_data, profit_percent,
            profit_amount, profit_snapshot, bank_name, account_holder, account_number,
            child_agent_id, child_agent_profit_amount
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1::integer,$14,$15,$16,$17,$18)
         RETURNING id`,
        [
            input.userId, input.agentId, input.cashierId || null, input.type, input.amount, input.method,
            input.recipientAccount || '', input.transactionId || '',
            input.paymentMessage || input.sms || input.rawMessage || '',
            input.receiptMime || null,
            input.receiptData || null, input.profitPercent || 0, input.profitAmount || 0,
            input.bankName || '', input.accountHolder || '', input.accountNumber || '',
            split.childAgentId, split.childProfitAmount
        ]
    );
    return Number(result.rows[0].id);
}

async function createRequest(input) {
    await ready;
    const requestId = await insertCorepayRequest(pool, input);
    if (input.type === 'deposit') {
        try {
            await paymentVerification.queueVerifyEtVerification({
                sourceType: 'corepay',
                sourceRequestId: requestId,
                transactionId: input.transactionId,
                reference: input.reference || '',
                referenceNumber: input.referenceNumber || '',
                provider: input.method,
                method: input.method,
                bankName: input.bankName || '',
                settlementAccount: input.recipientAccount,
                accountNumber: input.accountNumber,
                senderAccount: input.senderAccount,
                senderName: input.senderName,
                phone: input.phone || input.phoneNumber || input.senderPhone,
                senderPhone: input.senderPhone,
                receiptUrl: input.receiptUrl,
                sms: input.sms || input.rawMessage || '',
                rawMessage: input.rawMessage || input.sms || '',
                amount: input.amount
            });
        } catch (error) {
            console.error(`[PAYMENT VERIFY] Could not submit COREPAY request #${requestId}:`, error.message);
        }
    }
    return requestId;
}

async function createAssignedCorepayRequest(input) {
    await ready;
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        await client.query('SELECT pg_advisory_xact_lock(724192681::bigint)');
        const reservationResult = await client.query(`
            SELECT agent_id, recipient_rule, payment_accounts_snapshot
            FROM corepay_assignment_reservations
            WHERE token = $1 AND user_id = $2::bigint
              AND consumed_request_id IS NULL AND expires_at > CURRENT_TIMESTAMP
            FOR UPDATE
        `, [input.assignmentToken, input.userId]);
        const reservation = reservationResult.rows[0];
        if (!reservation || Number(reservation.agent_id) !== Number(input.agentId) ||
            (input.recipientRule === 'online-own-shop' &&
                reservation.recipient_rule !== 'online-own-shop')) {
            const error = new Error(
                'Your COREPAY team assignment expired or changed. Refresh COREPAY and confirm the displayed payment account before sending money.'
            );
            error.code = 'COREPAY_ASSIGNMENT_INVALID';
            throw error;
        }
        const paymentAccounts = parseJsonSnapshot(reservation.payment_accounts_snapshot);
        const assignedAccount = paymentAccounts.find(account =>
            String(account.id) === String(input.paymentAccountId)
        );
        if (!assignedAccount) {
            const error = new Error(
                'The selected payment account is not part of your assigned COREPAY team. Refresh COREPAY and verify the displayed account.'
            );
            error.code = 'COREPAY_ASSIGNMENT_INVALID';
            throw error;
        }
        const requestId = await insertCorepayRequest(client, input);
        await client.query(`
            UPDATE corepay_assignment_reservations
            SET consumed_request_id = $1::bigint, consumed_at = CURRENT_TIMESTAMP
            WHERE token = $2
        `, [requestId, input.assignmentToken]);
        await client.query('COMMIT');
        transactionStarted = false;
        if (input.type === 'deposit') {
            try {
                await paymentVerification.queueVerifyEtVerification({
                    sourceType: 'corepay',
                    sourceRequestId: requestId,
                    transactionId: input.transactionId,
                    reference: input.reference || '',
                    referenceNumber: input.referenceNumber || '',
                    provider: input.method,
                    method: input.method,
                    bankName: input.bankName || '',
                    settlementAccount: input.recipientAccount,
                    accountNumber: input.accountNumber,
                    senderAccount: input.senderAccount,
                    senderName: input.senderName,
                    phone: input.phone || input.phoneNumber || input.senderPhone,
                    senderPhone: input.senderPhone,
                    receiptUrl: input.receiptUrl,
                    sms: input.sms || input.rawMessage || '',
                    rawMessage: input.rawMessage || input.sms || '',
                    amount: input.amount
                });
            } catch (error) {
                console.error(`[PAYMENT VERIFY] Could not submit assigned COREPAY request #${requestId}:`, error.message);
            }
        }
        return requestId;
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Assigned COREPAY request rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function getReceipt(id) {
    await ready;
    return one('SELECT agent_id, receipt_mime, receipt_data FROM corepay_requests WHERE id = $1', [id]);
}

async function getRequestParticipants(requestId) {
    await ready;
    return one('SELECT id, user_id, agent_id FROM corepay_requests WHERE id = $1', [requestId]);
}

async function deleteRequest(id, agentId) {
    await ready;
    const result = await run(
        `DELETE FROM corepay_requests
         WHERE id = $1 AND status IN ('pending', 'rejected')
           AND ($2::int IS NULL OR agent_id = $2)`,
        [id, agentId || null]
    );
    return result.changes;
}

async function updateMessage(id, agentId, message) {
    await ready;
    const result = await run(
        `UPDATE corepay_requests
         SET agent_message = $1, reviewed_by = $2, updated_at = CURRENT_TIMESTAMP
         WHERE id = $3 AND ($4::int IS NULL OR agent_id = $4)`,
        [message, agentId ? String(agentId) : 'Finance', id, agentId || null]
    );
    return result.changes;
}

async function updateFinanceMessage(id, message) {
    await ready;
    const result = await run(
        'UPDATE corepay_requests SET finance_message = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
        [message, id]
    );
    return result.changes;
}

async function listRequestMessages(requestId, participantRole = 'root', participantId = null) {
    await ready;
    let sql = `SELECT id, request_id, sender_role, sender_id, sender_name,
                      recipient_role, recipient_id, message, created_at
               FROM corepay_request_messages
               WHERE request_id = $1`;
    const params = [requestId];
    if (participantRole === 'agent' || participantRole === 'customer') {
        if (!Number.isSafeInteger(Number(participantId)) || Number(participantId) < 1) {
            throw new Error('Invalid COREPAY conversation participant');
        }
        sql += ` AND ((sender_role = $2 AND sender_id = $3)
                      OR (recipient_role = $2 AND recipient_id = $3))`;
        params.push(participantRole, Number(participantId));
    } else if (participantRole !== 'root') {
        throw new Error('Invalid COREPAY conversation participant');
    }
    sql += ' ORDER BY created_at ASC, id ASC';
    return all(sql, params);
}

async function addRequestMessage(input) {
    await ready;
    const request = await getRequestParticipants(input.requestId);
    if (!request) throw new Error('COREPAY request not found');
    const validRoles = ['root', 'agent', 'customer'];
    if (!validRoles.includes(input.senderRole) || !validRoles.includes(input.recipientRole) || input.senderRole === input.recipientRole) {
        throw new Error('Choose a valid message recipient');
    }
    const expectedRecipientId = input.recipientRole === 'agent'
        ? Number(request.agent_id)
        : input.recipientRole === 'customer' ? Number(request.user_id) : null;
    if (input.recipientId !== expectedRecipientId) throw new Error('Message recipient does not belong to this request');
    const expectedSenderId = input.senderRole === 'agent'
        ? Number(request.agent_id)
        : input.senderRole === 'customer' ? Number(request.user_id) : null;
    if (input.senderId !== expectedSenderId) throw new Error('Message sender does not belong to this request');
    return one(
        `INSERT INTO corepay_request_messages
         (request_id, sender_role, sender_id, sender_name, recipient_role, recipient_id, message)
         VALUES ($1,$2,$3,$4,$5,$6,$7)
         RETURNING id, request_id, sender_role, sender_id, sender_name,
                   recipient_role, recipient_id, message, created_at`,
        [
            input.requestId, input.senderRole, input.senderId, input.senderName,
            input.recipientRole, input.recipientId, input.message
        ]
    );
}

async function getAgentFinanceSummary(agentId, filters = {}) {
    await ready;
    const filter = buildRequestFilter({ ...filters, agentId, status: '' });
    const summary = await one(
        `SELECT
            COUNT(*)::int AS total_count,
            COALESCE(SUM(CASE WHEN r.type = 'deposit' THEN 1 ELSE 0 END), 0)::int AS deposit_count,
            COALESCE(SUM(CASE WHEN r.type = 'deposit' THEN r.amount ELSE 0 END), 0) AS deposit_amount,
            COALESCE(SUM(CASE WHEN r.type = 'withdraw' THEN 1 ELSE 0 END), 0)::int AS withdraw_count,
            COALESCE(SUM(CASE WHEN r.type = 'withdraw' THEN r.amount ELSE 0 END), 0) AS withdraw_amount,
            COALESCE(SUM(CASE WHEN r.status = 'accepted' THEN 1 ELSE 0 END), 0)::int AS accepted_count,
            COALESCE(SUM(CASE WHEN r.status = 'rejected' THEN 1 ELSE 0 END), 0)::int AS rejected_count,
            COALESCE(SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END), 0)::int AS pending_count,
            COALESCE(SUM(CASE WHEN r.status = 'pending' THEN r.amount ELSE 0 END), 0) AS pending_amount,
            COALESCE(SUM(CASE WHEN r.type = 'withdraw' AND r.status = 'accepted'
                AND r.refunded_at IS NULL THEN CASE
                    WHEN a.role = 'agent' AND r.child_agent_id = a.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END ELSE 0 END), 0) AS withdraw_profit,
            COALESCE(SUM(CASE WHEN r.type = 'deposit' AND r.status = 'accepted'
                AND r.profit_settled = TRUE THEN CASE
                    WHEN a.role = 'agent' AND r.child_agent_id = a.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END ELSE 0 END), 0) AS customer_deposit_profit,
            COALESCE(SUM(CASE WHEN r.type = 'deposit' AND r.status = 'accepted'
                AND r.profit_settled IS NOT TRUE THEN CASE
                    WHEN a.role = 'agent' AND r.child_agent_id = a.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END ELSE 0 END), 0) AS pending_customer_deposit_profit,
            COALESCE(SUM(CASE WHEN r.type = 'deposit' AND r.status = 'accepted'
                THEN CASE WHEN a.role = 'agent' AND r.child_agent_id = a.id
                    THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END ELSE 0 END), 0) AS total_customer_deposit_profit
         FROM corepay_requests r
         LEFT JOIN users u ON u.id = r.user_id
         LEFT JOIN users a ON a.id = r.agent_id
         ${filter.where}`,
        filter.params
    );
    const walletProfit = await one(
        `SELECT COALESCE(SUM(profit_amount), 0) AS total
         FROM agent_wallet_requests
         WHERE agent_id = $1 AND type = 'deposit' AND status = 'accepted'`,
        [agentId]
    );
    const customerDepositProfit = Number(summary.customer_deposit_profit) || 0;
    const walletDepositProfit = Number(walletProfit.total) || 0;
    return {
        totalCount: Number(summary.total_count) || 0,
        depositCount: Number(summary.deposit_count) || 0,
        depositAmount: Number(summary.deposit_amount) || 0,
        withdrawCount: Number(summary.withdraw_count) || 0,
        withdrawAmount: Number(summary.withdraw_amount) || 0,
        acceptedCount: Number(summary.accepted_count) || 0,
        rejectedCount: Number(summary.rejected_count) || 0,
        pendingCount: Number(summary.pending_count) || 0,
        pendingAmount: Number(summary.pending_amount) || 0,
        withdrawProfit: Number(summary.withdraw_profit) || 0,
        customerDepositProfit,
        pendingCustomerDepositProfit: Number(summary.pending_customer_deposit_profit) || 0,
        totalCustomerDepositProfit: Number(summary.total_customer_deposit_profit) || 0,
        walletDepositProfit,
        depositProfitEarned: Math.round((customerDepositProfit + walletDepositProfit) * 100) / 100
    };
}

async function reviewRequest(id, agent, decision, payout = null, verifiedPayment = null) {
    await ready;
    if (!['accept', 'reject', 'pending'].includes(decision)) throw new Error('Choose accept, reject, or pending');
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const initialRequestResult = await client.query(
            'SELECT * FROM corepay_requests WHERE id = $1',
            [id]
        );
        const initialRequest = initialRequestResult.rows[0];
        if (initialRequest?.type === 'deposit') {
            await paymentVerification.lockVerifyEtReceipt(client, initialRequest.transaction_id);
        }
        const requestResult = await client.query(
            'SELECT * FROM corepay_requests WHERE id = $1 FOR UPDATE',
            [id]
        );
        const request = requestResult.rows[0];
        if (!request) throw new Error('COREPAY request not found');
        if (agent && Number(request.agent_id) !== Number(agent.id)) throw new Error('This request is assigned to another agent');
        const allowedStatuses = request.type === 'deposit'
            ? ['pending', 'manual_review']
            : ['pending'];
        if (!allowedStatuses.includes(String(request.status).toLowerCase())) {
            throw new Error(`This request has already been ${request.status}`);
        }
        if (decision === 'pending') {
            if (request.type !== 'deposit') {
                throw new Error('Only COREPAY deposits can be returned to pending review');
            }
            const pendingUpdate = await client.query(
                `UPDATE corepay_requests
                 SET status = 'pending', reviewed_by = $2::text,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $1::bigint AND status IN ('pending', 'manual_review')
                 RETURNING id`,
                [id, agent ? agent.username : 'Finance']
            );
            if (pendingUpdate.rowCount !== 1) {
                throw new Error('This request is no longer available for pending review');
            }
            const pendingResult = await client.query(
                `SELECT r.id, r.type, r.amount, r.method, r.status, r.user_id,
                        r.profit_percent, r.profit_amount, r.profit_snapshot, r.profit_settled,
                        u.username AS customer_username, u.balance AS customer_balance
                 FROM corepay_requests r
                 LEFT JOIN users u ON u.id = r.user_id
                 WHERE r.id = $1::bigint`,
                [id]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            return pendingResult.rows[0];
        }

        let profitSettled = null;
        if (decision === 'accept') {
            if (request.type === 'deposit') {
                const duplicateReceipt =
                    await paymentVerification.rejectDuplicateReceiptBeforeManualApproval(
                        client,
                        'corepay',
                        Number(request.id),
                        request.transaction_id,
                        agent?.username || 'Finance'
                    );
                if (duplicateReceipt) {
                    const rejected = await client.query(
                        `SELECT r.id, r.type, r.amount, r.method, r.status, r.user_id,
                                r.profit_percent, r.profit_amount, r.profit_snapshot, r.profit_settled,
                                u.username AS customer_username, u.balance AS customer_balance
                         FROM corepay_requests r
                         LEFT JOIN users u ON u.id = r.user_id
                         WHERE r.id = $1`,
                        [id]
                    );
                    await client.query('COMMIT');
                    transactionStarted = false;
                    return rejected.rows[0];
                }
                if (verifiedPayment) {
                    await recordVerifyEtDeposit(client, 'corepay', request, verifiedPayment);
                } else if (!await paymentVerification.recordManualDepositApproval(
                    client,
                    'corepay',
                    {
                        ...request,
                        message: request.payment_message || ''
                    },
                    agent?.username || 'Finance'
                )) {
                    throw Object.assign(new Error(
                        'Receipt/reference is already linked to another deposit.'
                    ), {
                        code: 'PAYMENT_VERIFICATION_DUPLICATE',
                        status: 409
                    });
                }
            }
            if (request.type === 'withdraw' && (!payout || !payout.data)) {
                throw new Error('Attach a JPG, PNG, or PDF payout receipt before accepting this withdrawal');
            }
            const transferAgentId = agent ? Number(agent.id) : null;
            if (agent && (!Number.isSafeInteger(transferAgentId) || transferAgentId < 1 ||
                transferAgentId === Number(request.user_id))) {
                throw new Error('The assigned agent account is invalid');
            }
            const childProfitAmount = Math.round((Number(request.child_agent_profit_amount) || 0) * 100) / 100;
            const accountIds = agent ? [request.user_id, transferAgentId] : [request.user_id];
            if (agent && request.child_agent_id) {
                accountIds.push(request.child_agent_id);
            }
            const accountsResult = await client.query(`SELECT id, username, balance, role, parent_agent_id FROM users
                WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`, [accountIds]);
            const accounts = new Map(accountsResult.rows.map(account => [String(account.id), account]));
            const user = accounts.get(String(request.user_id));
            const agentAccount = agent ? accounts.get(String(transferAgentId)) : null;
            const childAgentAccount = agent && request.child_agent_id
                ? accounts.get(String(request.child_agent_id))
                : null;
            if (!user) throw new Error('Customer account no longer exists');
            if (agent && (!agentAccount || !['master_agent', 'own_shop', 'agent'].includes(agentAccount.role))) {
                throw new Error('Agent account no longer exists');
            }
            if (agentAccount?.role === 'agent' && request.child_agent_id &&
                String(request.child_agent_id) !== String(request.agent_id)) {
                throw new Error('COREPAY Child Agent share does not match the assigned Child Agent');
            }
            if (agent && request.child_agent_id && (!childAgentAccount || childAgentAccount.role !== 'agent')) {
                throw new Error('Child Agent account for the profit share no longer exists');
            }
            let parentAgentAccount = null;
            if (agentAccount?.role === 'agent' && request.child_agent_id) {
                const parentId = Number(agentAccount.parent_agent_id);
                const parentResult = await client.query(
                    `SELECT id, username, balance, role FROM users
                     WHERE id = $1::bigint AND role = 'master_agent' FOR UPDATE`,
                    [parentId]
                );
                parentAgentAccount = parentResult.rows[0] || null;
                if (!parentAgentAccount) throw new Error('Parent Master Agent account no longer exists');
            }
            const amount = Number(request.amount);
            const oldBalance = Number(user.balance) || 0;
            const oldAgentBalance = agentAccount ? Number(agentAccount.balance) || 0 : null;
            if (request.type === 'withdraw' && oldBalance < amount) {
                throw new Error('The customer balance is no longer sufficient for this withdrawal');
            }
            const newBalance = Math.round((oldBalance + (request.type === 'deposit' ? amount : -amount)) * 100) / 100;
            let newAgentBalance = null;
            if (agentAccount) {
                if (request.type === 'deposit' && oldAgentBalance < amount) {
                    throw Object.assign(new Error(
                        agentAccount.role === 'agent'
                            ? 'The Child Agent Grand Balance is not sufficient to complete this COREPAY deposit.'
                            : 'The agent available wallet balance is not sufficient to complete this customer deposit.'
                    ), { status: 409, code: 'INSUFFICIENT_AGENT_WALLET_BALANCE' });
                }
                let depositProfit = 0;
                let withdrawalProfit = 0;
                if (request.type === 'deposit') {
                    depositProfit = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
                    profitSettled = depositProfit <= 0;
                    if (depositProfit > 0) {
                        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
                        if (!poolResult.rows[0]) {
                            throw Object.assign(new Error('The platform fund pool is unavailable'), { status: 503 });
                        }
                        const poolBalance = Number(poolResult.rows[0].balance);
                        if (!Number.isFinite(poolBalance)) {
                            throw Object.assign(new Error('The platform fund pool balance is invalid'), { status: 503 });
                        }
                        const poolBalanceAfter = Math.round((poolBalance - depositProfit) * 100) / 100;
                        await client.query(
                            'UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                            [poolBalanceAfter]
                        );
                        await client.query(`INSERT INTO fund_ledger
                            (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                            VALUES ($1::bigint, $2::numeric, $3::numeric, 'corepay_agent_profit',
                                    'corepay_requests', $4::bigint, $5::text)`,
                        [request.agent_id, -depositProfit, poolBalanceAfter, request.id,
                            `COREPAY customer deposit profit at ${Number(request.profit_percent) || 0}%; Master Agent ${depositProfit - childProfitAmount}, Child Agent ${childProfitAmount}`]);
                        profitSettled = true;
                    }
                } else {
                    withdrawalProfit = Math.round((Number(request.profit_amount) || 0) * 100) / 100;
                    profitSettled = withdrawalProfit <= 0;
                    if (withdrawalProfit > 0) {
                        const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
                        if (!poolResult.rows[0]) {
                            throw Object.assign(new Error('The platform fund pool is unavailable'), { status: 503 });
                        }
                        const poolBalance = Number(poolResult.rows[0].balance);
                        if (!Number.isFinite(poolBalance)) {
                            throw Object.assign(new Error('The platform fund pool balance is invalid'), { status: 503 });
                        }
                        const poolBalanceAfter = Math.round((poolBalance - withdrawalProfit) * 100) / 100;
                        await client.query(
                            'UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                            [poolBalanceAfter]
                        );
                        await client.query(`INSERT INTO fund_ledger
                            (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                            VALUES ($1::bigint, $2::numeric, $3::numeric, 'corepay_agent_profit',
                                    'corepay_requests', $4::bigint, $5::text)`,
                        [request.agent_id, -withdrawalProfit, poolBalanceAfter, request.id,
                            `COREPAY customer withdrawal profit at ${Number(request.profit_percent) || 0}%; Master Agent ${withdrawalProfit - childProfitAmount}, Child Agent ${childProfitAmount}`]);
                        profitSettled = true;
                    }
                }
                const grossProfit = request.type === 'deposit' ? depositProfit : withdrawalProfit;
                if (childProfitAmount < 0 || childProfitAmount > grossProfit) {
                    throw new Error('COREPAY Child Agent profit split is invalid');
                }
                const ownerProfitAmount = agentAccount.role === 'agent' && request.child_agent_id
                    ? childProfitAmount
                    : grossProfit - childProfitAmount;
                newAgentBalance = Math.round((oldAgentBalance +
                    (request.type === 'deposit'
                        ? -amount + (profitSettled ? ownerProfitAmount : 0)
                        : amount + (profitSettled ? ownerProfitAmount : 0))) * 100) / 100;
                if (parentAgentAccount && profitSettled) {
                    const parentShare = Math.round((grossProfit - childProfitAmount) * 100) / 100;
                    if (parentShare > 0) {
                        const parentBefore = Number(parentAgentAccount.balance) || 0;
                        const parentAfter = Math.round((parentBefore + parentShare) * 100) / 100;
                        await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                            WHERE id = $2::bigint AND role = 'master_agent'`,
                        [parentAfter, parentAgentAccount.id]);
                        await client.query(`INSERT INTO transactions
                            (user_id, username, transaction_type, amount, method, reference,
                             balance_before, balance_after, status, created_at)
                            VALUES ($1::bigint, $2::text, 'agent_child_payment_profit', $3::numeric,
                                    'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
                        [parentAgentAccount.id, parentAgentAccount.username, parentShare,
                            `corepay:${request.id}:master`, parentBefore, parentAfter]);
                    }
                }
                if (childAgentAccount && profitSettled &&
                    String(childAgentAccount.id) !== String(agentAccount.id)) {
                    const childBalanceBefore = Number(childAgentAccount.balance) || 0;
                    const childBalanceAfter = Math.round((childBalanceBefore + childProfitAmount) * 100) / 100;
                    await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                        WHERE id = $2::bigint AND role = 'agent'`,
                    [childBalanceAfter, childAgentAccount.id]);
                    if (childProfitAmount > 0) {
                        await client.query(`INSERT INTO transactions
                            (user_id, username, transaction_type, amount, method, reference,
                             balance_before, balance_after, status, created_at)
                            VALUES ($1::bigint, $2::text, 'agent_child_payment_profit', $3::numeric,
                                    'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
                        [childAgentAccount.id, childAgentAccount.username, childProfitAmount,
                            `corepay:${request.id}`, childBalanceBefore, childBalanceAfter]);
                    }
                }
            }
            await client.query(
                'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [newBalance, user.id]
            );
            if (agentAccount) {
                await client.query(
                    'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                    [newAgentBalance, agentAccount.id]
                );
                if (agentAccount.role === 'agent' && request.child_agent_id &&
                    String(request.child_agent_id) === String(agentAccount.id) &&
                    childProfitAmount > 0 && profitSettled) {
                    const childBalanceBeforeProfit = Math.round((oldAgentBalance +
                        (request.type === 'deposit' ? -amount : amount)) * 100) / 100;
                    await client.query(`INSERT INTO transactions
                        (user_id, username, transaction_type, amount, method, reference,
                         balance_before, balance_after, status, created_at)
                        VALUES ($1::bigint, $2::text, 'agent_child_payment_profit', $3::numeric,
                                'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
                    [agentAccount.id, agentAccount.username, childProfitAmount,
                        `corepay:${request.id}:child`, childBalanceBeforeProfit, newAgentBalance]);
                }
            }
        }

        const statusUpdate = await client.query(
            `UPDATE corepay_requests
             SET status = $1, reviewed_by = $2,
                 receipt_mime = CASE WHEN $3 = 'withdraw' THEN $4 ELSE receipt_mime END,
                 receipt_data = CASE WHEN $3 = 'withdraw' THEN $5 ELSE receipt_data END,
                 transaction_id = CASE WHEN $3 = 'withdraw' THEN $6 ELSE transaction_id END,
                 agent_transfer_amount = CASE WHEN $3 = 'withdraw' AND $1 = 'accepted' THEN amount ELSE agent_transfer_amount END,
                 agent_wallet_transfer_applied = CASE WHEN $1 = 'accepted' AND $8::boolean THEN TRUE ELSE agent_wallet_transfer_applied END,
                 agent_withdrawal_debit_applied = CASE WHEN $1 = 'accepted' AND $3 = 'withdraw' AND $8::boolean THEN FALSE ELSE agent_withdrawal_debit_applied END,
                 profit_settled = CASE WHEN $1 = 'accepted' AND $3 IN ('deposit', 'withdraw')
                     AND $8::boolean THEN $9::boolean ELSE profit_settled END,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $7 AND status IN ('pending', 'manual_review')
             RETURNING id`,
            [
                decision === 'accept' ? 'accepted' : 'rejected',
                agent ? agent.username : 'Finance',
                request.type,
                payout?.mime || null,
                payout?.data || null,
                payout?.transactionId || '',
                id,
                Boolean(agent),
                profitSettled
            ]
        );
        if (statusUpdate.rowCount !== 1) {
            throw new Error('This request is no longer available for review');
        }
        const updated = await client.query(
            `SELECT r.id, r.type, r.amount, r.method, r.status, r.user_id,
                    r.profit_percent, r.profit_amount, r.profit_snapshot, r.profit_settled,
                    u.username AS customer_username, u.balance AS customer_balance
             FROM corepay_requests r
             LEFT JOIN users u ON u.id = r.user_id
             WHERE r.id = $1`,
            [id]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return updated.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY review rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function refundAcceptedWithdrawal(id, admin, reason) {
    await ready;
    if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
        throw new Error('Enter a refund reason of 1–500 characters');
    }
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(
            `SELECT id, user_id, agent_id, amount, agent_transfer_amount, profit_amount, child_agent_id,
                    child_agent_profit_amount, profit_settled,
                    agent_wallet_transfer_applied, agent_withdrawal_debit_applied, status, refunded_at
             FROM corepay_requests WHERE id = $1 AND type = 'withdraw' FOR UPDATE`,
            [id]
        );
        const request = requestResult.rows[0];
        if (!request) throw new Error('Accepted withdrawal request not found');
        if (request.status !== 'accepted') throw new Error('Only accepted withdrawals can be refunded');
        if (request.refunded_at) throw new Error('This withdrawal has already been refunded');

        const walletTransferApplied = request.agent_wallet_transfer_applied === true;
        const settledProfit = request.profit_settled === true
            ? Math.round((Number(request.profit_amount) || 0) * 100) / 100
            : 0;
        const childProfitAmount = settledProfit > 0
            ? Math.round((Number(request.child_agent_profit_amount) || 0) * 100) / 100
            : 0;
        if (childProfitAmount < 0 || childProfitAmount > settledProfit) {
            throw new Error('COREPAY Child Agent profit split is invalid');
        }
        const accountIds = walletTransferApplied ? [request.user_id, request.agent_id] : [request.user_id];
        if (walletTransferApplied && request.child_agent_id) {
            accountIds.push(request.child_agent_id);
        }
        const customerResult = await client.query(`SELECT id, username, balance, role, parent_agent_id FROM users
            WHERE id = ANY($1::bigint[])
               OR id IN (
                   SELECT parent_agent_id FROM users
                   WHERE id = ANY($1::bigint[]) AND role = 'agent'
               )
            ORDER BY id FOR UPDATE`, [accountIds]);
        const accounts = new Map(customerResult.rows.map(account => [String(account.id), account]));
        const customer = accounts.get(String(request.user_id));
        if (!customer) throw new Error('Customer account no longer exists');
        const agentAccount = walletTransferApplied ? accounts.get(String(request.agent_id)) : null;
        if (walletTransferApplied && (!agentAccount || !['master_agent', 'own_shop', 'agent'].includes(agentAccount.role))) {
            throw new Error('Agent account no longer exists');
        }
        if (agentAccount?.role === 'agent' && request.child_agent_id &&
            String(request.child_agent_id) !== String(request.agent_id)) {
            throw new Error('COREPAY Child Agent share does not match the assigned Child Agent');
        }
        const childAgentIsOwner = Boolean(agentAccount && request.child_agent_id) &&
            agentAccount.role === 'agent' &&
            String(request.child_agent_id) === String(request.agent_id);
        const parentAgentAccount = childAgentIsOwner
            ? accounts.get(String(agentAccount.parent_agent_id))
            : null;
        if (childAgentIsOwner &&
            (!parentAgentAccount || parentAgentAccount.role !== 'master_agent')) {
            throw new Error('Parent Master Agent account no longer exists');
        }
        const amount = Number(request.amount);
        const oldCustomerBalance = Number(customer.balance) || 0;
        const newCustomerBalance = Math.round((oldCustomerBalance + amount) * 100) / 100;
        const agentBalance = agentAccount ? Number(agentAccount.balance) || 0 : null;
        const withdrawalDebitApplied = request.agent_withdrawal_debit_applied === true;
        const agentDebit = withdrawalDebitApplied ? 0 : amount;
        const masterProfitAmount = settledProfit - childProfitAmount;
        const ownerProfitReversal = childAgentIsOwner ? childProfitAmount : masterProfitAmount;
        const parentProfitReversal = childAgentIsOwner ? masterProfitAmount : 0;
        if (agentAccount && agentBalance < agentDebit + ownerProfitReversal) {
            throw new Error('The agent wallet no longer has enough balance to reverse this withdrawal');
        }
        if (parentAgentAccount &&
            (Number(parentAgentAccount.balance) || 0) < parentProfitReversal) {
            throw new Error('The Parent Master Agent wallet no longer has enough balance to reverse this withdrawal profit');
        }
        const childAgentAccount = walletTransferApplied && childProfitAmount > 0 && !childAgentIsOwner
            ? accounts.get(String(request.child_agent_id))
            : null;
        if (childProfitAmount > 0 && !childAgentIsOwner &&
            (!childAgentAccount || childAgentAccount.role !== 'agent')) {
            throw new Error('Child Agent account for the profit share no longer exists');
        }
        await client.query('UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2', [newCustomerBalance, customer.id]);
        if (agentAccount) {
            const newAgentBalance = Math.round((
                agentBalance + (withdrawalDebitApplied ? amount : -amount) - ownerProfitReversal
            ) * 100) / 100;
            await client.query(
                'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [newAgentBalance, agentAccount.id]
            );
            if (parentAgentAccount && parentProfitReversal > 0) {
                const parentBefore = Number(parentAgentAccount.balance) || 0;
                const parentAfter = Math.round((parentBefore - parentProfitReversal) * 100) / 100;
                await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                    WHERE id = $2::bigint AND role = 'master_agent'`,
                [parentAfter, parentAgentAccount.id]);
                await client.query(`INSERT INTO transactions
                    (user_id, username, transaction_type, amount, method, reference,
                     balance_before, balance_after, status, created_at)
                    VALUES ($1::bigint, $2::text, 'agent_child_payment_profit_refund', $3::numeric,
                            'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
                [parentAgentAccount.id, parentAgentAccount.username, -parentProfitReversal,
                    `corepay:${id}:master:refund`, parentBefore, parentAfter]);
            }
            if (settledProfit > 0) {
                const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
                const poolBalance = Number(poolResult.rows[0] && poolResult.rows[0].balance);
                if (!Number.isFinite(poolBalance)) {
                    throw new Error('The platform fund pool balance is unavailable or invalid');
                }
                const poolBalanceAfter = Math.round((poolBalance + settledProfit) * 100) / 100;
                await client.query(
                    'UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP WHERE id = 1',
                    [poolBalanceAfter]
                );
                await client.query(`INSERT INTO fund_ledger
                    (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                    VALUES ($1::bigint, $2::numeric, $3::numeric, 'corepay_agent_profit',
                            'corepay_requests', $4::bigint, $5::text)`,
                [request.agent_id, settledProfit, poolBalanceAfter, id,
                    'Reversed COREPAY customer withdrawal profit after refund']);
            }
        }
        if (childAgentAccount && childProfitAmount > 0) {
            const childBalanceBefore = Number(childAgentAccount.balance) || 0;
            if (childBalanceBefore < childProfitAmount) {
                throw new Error('The Child Agent wallet no longer has enough balance to reverse this withdrawal profit');
            }
            const childBalanceAfter = Math.round((childBalanceBefore - childProfitAmount) * 100) / 100;
            await client.query(`UPDATE users SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                WHERE id = $2::bigint AND role = 'agent'`,
            [childBalanceAfter, childAgentAccount.id]);
            await client.query(`INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, status, created_at)
                VALUES ($1::bigint, $2::text, 'agent_child_payment_profit_refund', $3::numeric,
                        'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
            [childAgentAccount.id, childAgentAccount.username, -childProfitAmount,
                `corepay:${id}:refund`, childBalanceBefore, childBalanceAfter]);
        }
        if (childAgentIsOwner && childProfitAmount > 0) {
            const childBalanceBefore = agentBalance;
            const childBalanceAfter = Math.round((childBalanceBefore - childProfitAmount) * 100) / 100;
            await client.query(`INSERT INTO transactions
                (user_id, username, transaction_type, amount, method, reference,
                 balance_before, balance_after, status, created_at)
                VALUES ($1::bigint, $2::text, 'agent_child_payment_profit_refund', $3::numeric,
                        'platform_profit', $4::text, $5::numeric, $6::numeric, 'completed', CURRENT_TIMESTAMP)`,
            [agentAccount.id, agentAccount.username, -childProfitAmount,
                `corepay:${id}:child:refund`, childBalanceBefore, childBalanceAfter]);
        }

        await client.query(
            `UPDATE corepay_requests
             SET refunded_at = CURRENT_TIMESTAMP, refund_reason = $1, updated_at = CURRENT_TIMESTAMP
             WHERE id = $2 AND status = 'accepted' AND refunded_at IS NULL`,
            [reason.trim(), id]
        );
        await client.query('COMMIT');
        transactionStarted = false;
        return {
            requestId: id,
            refundedAmount: amount,
            reversedAgentTransfer: walletTransferApplied ? Number(request.agent_transfer_amount) || 0 : 0,
            reversedProfit: Number(request.profit_amount) || 0,
            reason: reason.trim()
        };
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('COREPAY withdrawal-refund rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

function buildAgentWalletFilter({ agentId = null, from = null, to = null, search = '', type = '', status = '' } = {}) {
    const conditions = [];
    const params = [];
    const add = (expression, value) => {
        params.push(value);
        conditions.push(`${expression} $${params.length}`);
    };
    if (agentId) add('r.agent_id =', agentId);
    if (from) add('r.created_at >=', from);
    if (to) add('r.created_at <', to);
    if (type === 'deposit' || type === 'withdraw') add('r.type =', type);
    if (['pending', 'accepted', 'rejected'].includes(status)) add('r.status =', status);
    if (search) {
        const pattern = `%${search}%`;
        conditions.push(`(
            COALESCE(u.username, '') ILIKE $${params.length + 1}
            OR COALESCE(u.fullname, '') ILIKE $${params.length + 2}
            OR COALESCE(u.phone, '') ILIKE $${params.length + 3}
            OR COALESCE(r.transaction_id, '') ILIKE $${params.length + 4}
            OR COALESCE(r.recipient_account, '') ILIKE $${params.length + 5}
            OR COALESCE(r.bank_name, '') ILIKE $${params.length + 6}
            OR COALESCE(r.account_holder, '') ILIKE $${params.length + 7}
        )`);
        params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }
    return { where: conditions.length ? `WHERE ${conditions.join(' AND ')}` : '', params };
}

async function listAgentWalletRequests(agentId = null, options = {}) {
    await ready;
    if (typeof options === 'number') options = { limit: options };
    const limit = Number.isSafeInteger(Number(options.limit)) ? Math.min(Number(options.limit), 500) : 500;
    const offset = Number.isSafeInteger(Number(options.offset)) ? Math.max(Number(options.offset), 0) : 0;
    const filter = buildAgentWalletFilter({ ...options, agentId: agentId || options.agentId || null });
    return all(
        `SELECT r.*, u.username AS agent_username, u.role AS agent_role,
                u.fullname AS agent_full_name, u.phone AS agent_phone, u.balance AS agent_balance,
                CASE WHEN r.receipt_data IS NULL THEN FALSE ELSE TRUE END AS has_receipt
         FROM agent_wallet_requests r
         LEFT JOIN users u ON u.id = r.agent_id
         ${filter.where}
         ORDER BY r.created_at DESC LIMIT $${filter.params.length + 1} OFFSET $${filter.params.length + 2}`,
        [...filter.params, limit, offset]
    );
}

async function countAgentWalletRequests(options = {}) {
    await ready;
    const filter = buildAgentWalletFilter(options);
    const result = await one(
        `SELECT COUNT(*)::int AS count
         FROM agent_wallet_requests r
         LEFT JOIN users u ON u.id = r.agent_id
         ${filter.where}`,
        filter.params
    );
    return Number(result.count) || 0;
}

async function getAgentWalletRequestSummary(options = {}) {
    await ready;
    const filter = buildAgentWalletFilter(options);
    const summary = await one(
        `SELECT COUNT(*)::int AS total_count,
                COALESCE(SUM(CASE WHEN r.type = 'deposit' THEN 1 ELSE 0 END), 0)::int AS deposit_count,
                COALESCE(SUM(CASE WHEN r.type = 'deposit' THEN r.amount ELSE 0 END), 0) AS deposit_amount,
                COALESCE(SUM(CASE WHEN r.type = 'deposit' AND r.status = 'accepted' THEN r.profit_amount ELSE 0 END), 0) AS deposit_profit,
                COALESCE(SUM(CASE WHEN r.type = 'withdraw' THEN 1 ELSE 0 END), 0)::int AS withdraw_count,
                COALESCE(SUM(CASE WHEN r.type = 'withdraw' THEN r.amount ELSE 0 END), 0) AS withdraw_amount,
                COALESCE(SUM(CASE WHEN r.status = 'pending' THEN 1 ELSE 0 END), 0)::int AS pending_count,
                COALESCE(SUM(CASE WHEN r.status = 'pending' THEN r.amount ELSE 0 END), 0) AS pending_amount
         FROM agent_wallet_requests r
         LEFT JOIN users u ON u.id = r.agent_id
         ${filter.where}`,
        filter.params
    );
    let corepayDepositProfit = 0;
    let withdrawalProfit = 0;
    if (options.type !== 'withdraw' && (!options.status || options.status === 'accepted')) {
        const conditions = [
            "r.type = 'deposit'",
            "r.status = 'accepted'",
            'r.profit_settled = TRUE'
        ];
        const params = [];
        const add = (expression, value) => {
            params.push(value);
            conditions.push(`${expression} $${params.length}`);
        };
        if (options.agentId) add('r.agent_id =', options.agentId);
        if (options.from) add('r.created_at >=', options.from);
        if (options.to) add('r.created_at <', options.to);
        if (options.search) {
            const pattern = `%${options.search}%`;
            conditions.push(`(
                COALESCE(u.username, '') ILIKE $${params.length + 1}
                OR COALESCE(u.fullname, '') ILIKE $${params.length + 2}
                OR COALESCE(u.phone, '') ILIKE $${params.length + 3}
                OR COALESCE(r.transaction_id, '') ILIKE $${params.length + 4}
                OR COALESCE(r.bank_name, '') ILIKE $${params.length + 5}
                OR COALESCE(r.account_number, '') ILIKE $${params.length + 6}
                OR COALESCE(r.account_holder, '') ILIKE $${params.length + 7}
            )`);
            params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
        }
        const customerDepositProfit = await one(
            `SELECT COALESCE(SUM(CASE
                    WHEN u.role = 'agent' AND r.child_agent_id = u.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END), 0) AS total
             FROM corepay_requests r
             LEFT JOIN users u ON u.id = r.agent_id
             WHERE ${conditions.join(' AND ')}`,
            params
        );
        corepayDepositProfit = Number(customerDepositProfit.total) || 0;
    }
    if (options.type !== 'deposit' && (!options.status || options.status === 'accepted')) {
        const buildCustomerProfitFilter = (customerIdColumn, detailColumns, extraConditions = []) => {
            const conditions = [
                "r.type = 'withdraw'",
                "r.status = 'accepted'",
                ...extraConditions
            ];
            const params = [];
            const add = (expression, value) => {
                params.push(value);
                conditions.push(`${expression} $${params.length}`);
            };
            if (options.agentId) add('r.agent_id =', options.agentId);
            if (options.from) add('r.created_at >=', options.from);
            if (options.to) add('r.created_at <', options.to);
            if (options.search) {
                const pattern = `%${options.search}%`;
                const searchFields = [
                    'u.username', 'u.fullname', 'u.phone',
                    'customer.username', 'customer.fullname', 'customer.phone',
                    ...detailColumns
                ];
                const searchStart = params.length + 1;
                conditions.push(`(${searchFields.map((field, index) =>
                    `COALESCE(${field}, '') ILIKE $${searchStart + index}`
                ).join(' OR ')})`);
                params.push(...searchFields.map(() => pattern));
            }
            return {
                where: conditions.join(' AND '),
                params,
                customerJoin: `LEFT JOIN users customer ON customer.id = r.${customerIdColumn}`
            };
        };
        const corepayFilter = buildCustomerProfitFilter(
            'user_id',
            ['r.transaction_id', 'r.recipient_account', 'r.bank_name', 'r.account_holder'],
            ['r.profit_settled = TRUE', 'r.refunded_at IS NULL']
        );
        const merchantFilter = buildCustomerProfitFilter(
            'customer_id',
            ['r.merchant_id'],
            ['COALESCE(r.profit_settled, TRUE) = TRUE']
        );
        const [corepayProfit, merchantProfit] = await Promise.all([
            one(`SELECT COALESCE(SUM(CASE
                    WHEN u.role = 'agent' AND r.child_agent_id = u.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END), 0) AS total
                FROM corepay_requests r
                LEFT JOIN users u ON u.id = r.agent_id
                ${corepayFilter.customerJoin}
                WHERE ${corepayFilter.where}`, corepayFilter.params),
            one(`SELECT COALESCE(SUM(CASE
                    WHEN u.role = 'agent' AND r.child_agent_id = u.id
                        THEN COALESCE(r.child_agent_profit_amount, 0)
                    ELSE r.profit_amount - COALESCE(r.child_agent_profit_amount, 0)
                END), 0) AS total
                FROM merchant_wallet_requests r
                LEFT JOIN users u ON u.id = r.agent_id
                ${merchantFilter.customerJoin}
                WHERE ${merchantFilter.where}`, merchantFilter.params)
        ]);
        withdrawalProfit = (Number(corepayProfit.total) || 0) + (Number(merchantProfit.total) || 0);
    }
    return {
        totalCount: Number(summary.total_count) || 0,
        depositCount: Number(summary.deposit_count) || 0,
        depositAmount: Number(summary.deposit_amount) || 0,
        depositProfit: Math.round(((Number(summary.deposit_profit) || 0) +
            corepayDepositProfit) * 100) / 100,
        withdrawalProfit: Math.round(withdrawalProfit * 100) / 100,
        withdrawCount: Number(summary.withdraw_count) || 0,
        withdrawAmount: Number(summary.withdraw_amount) || 0,
        pendingCount: Number(summary.pending_count) || 0,
        pendingAmount: Number(summary.pending_amount) || 0
    };
}

function accountProfitExpression(requestAlias, ownerAlias) {
    return `CASE
        WHEN ${ownerAlias}.role = 'agent' AND ${ownerAlias}.id = $1
             AND ${requestAlias}.child_agent_id = ${ownerAlias}.id
            THEN COALESCE(${requestAlias}.child_agent_profit_amount, 0)
        WHEN ${ownerAlias}.id = $1
            THEN ${requestAlias}.profit_amount - COALESCE(${requestAlias}.child_agent_profit_amount, 0)
        WHEN ${requestAlias}.child_agent_id = $1
            THEN COALESCE(${requestAlias}.child_agent_profit_amount, 0)
        WHEN ${ownerAlias}.role = 'agent' AND ${ownerAlias}.parent_agent_id = $1
             AND ${requestAlias}.child_agent_id = ${ownerAlias}.id
            THEN ${requestAlias}.profit_amount - COALESCE(${requestAlias}.child_agent_profit_amount, 0)
        ELSE 0
    END`;
}

async function getAgentProfitPeriodSummary(agentId, from = null, to = null) {
    await ready;
    const accountProfit = accountProfitExpression('r', 'owner');
    const result = await pool.query(
        `WITH corepay_profit AS (
            SELECT r.type, r.status, r.refunded_at, r.profit_settled,
                   r.updated_at, ${accountProfit} AS account_profit
            FROM corepay_requests r
            JOIN users owner ON owner.id = r.agent_id
            WHERE (r.agent_id = $1 OR r.child_agent_id = $1
                OR (owner.role = 'agent' AND owner.parent_agent_id = $1
                    AND r.child_agent_id = owner.id))
              AND ($2::timestamptz IS NULL OR r.updated_at >= $2::timestamptz)
              AND ($3::timestamptz IS NULL OR r.updated_at < $3::timestamptz)
        ), merchant_profit AS (
            SELECT r.type, r.status, r.profit_settled,
                   r.updated_at, ${accountProfit} AS account_profit
            FROM merchant_wallet_requests r
            JOIN users owner ON owner.id = r.agent_id
            WHERE (r.agent_id = $1 OR r.child_agent_id = $1
                OR (owner.role = 'agent' AND owner.parent_agent_id = $1
                    AND r.child_agent_id = owner.id))
              AND ($2::timestamptz IS NULL OR r.updated_at >= $2::timestamptz)
              AND ($3::timestamptz IS NULL OR r.updated_at < $3::timestamptz)
        )
        SELECT
            COALESCE((SELECT SUM(account_profit) FROM corepay_profit
                WHERE type = 'withdraw' AND status = 'accepted' AND refunded_at IS NULL
                    AND profit_settled = TRUE), 0)
              + COALESCE((SELECT SUM(account_profit) FROM merchant_profit
                WHERE type = 'withdraw' AND status = 'accepted'
                    AND COALESCE(profit_settled, TRUE) = TRUE), 0) AS customer_withdraw_profit,
            COALESCE((SELECT SUM(account_profit) FROM corepay_profit
                WHERE type = 'withdraw' AND status = 'accepted' AND refunded_at IS NULL
                    AND profit_settled IS NOT TRUE), 0)
              + COALESCE((SELECT SUM(account_profit) FROM merchant_profit
                WHERE type = 'withdraw' AND status = 'accepted' AND profit_settled = FALSE), 0)
                AS pending_customer_withdraw_profit,
            COALESCE((SELECT SUM(profit_amount) FROM agent_wallet_requests
                WHERE agent_id = $1 AND type = 'deposit' AND status = 'accepted'
                  AND ($2::timestamptz IS NULL OR updated_at >= $2::timestamptz)
                  AND ($3::timestamptz IS NULL OR updated_at < $3::timestamptz)), 0)
              + COALESCE((SELECT SUM(account_profit) FROM merchant_profit
                WHERE type = 'deposit' AND status = 'accepted'
                    AND COALESCE(profit_settled, TRUE) = TRUE), 0) AS wallet_deposit_profit,
            COALESCE((SELECT SUM(agent_profit) FROM agent_child_profit_ledger
                WHERE agent_id = $1
                  AND ($2::timestamptz IS NULL OR created_at >= $2::timestamptz)
                  AND ($3::timestamptz IS NULL OR created_at < $3::timestamptz)), 0)
                AS child_user_profit,
            COALESCE((SELECT SUM(account_profit) FROM corepay_profit
                WHERE type = 'deposit' AND status = 'accepted' AND profit_settled = TRUE), 0)
                AS customer_deposit_profit,
            COALESCE((SELECT SUM(account_profit) FROM corepay_profit
                WHERE type = 'deposit' AND status = 'accepted' AND profit_settled IS NOT TRUE), 0)
                AS pending_customer_deposit_profit`,
        [agentId, from, to]
    );
    return result.rows[0];
}

async function getAgentEarnedProfitSummary(
    agentId,
    excludeWithdrawalId = null,
    excludeProfitPayoutId = null,
    executor = pool
) {
    await ready;
    const accountProfitSum = (table, extraConditions) => `(SELECT COALESCE(SUM(${accountProfitExpression('r', 'owner')}), 0)
        FROM ${table} r
        JOIN users owner ON owner.id = r.agent_id
        WHERE (r.agent_id = $1 OR r.child_agent_id = $1
            OR (owner.role = 'agent' AND owner.parent_agent_id = $1
                AND r.child_agent_id = owner.id))
            AND ${extraConditions})`;
    const profitResult = await executor.query(
        `SELECT
            ${accountProfitSum('corepay_requests', "r.type = 'withdraw' AND r.status = 'accepted' AND r.refunded_at IS NULL AND r.profit_settled = TRUE")} AS customer_withdraw_profit,
            ${accountProfitSum('corepay_requests', "r.type = 'withdraw' AND r.status = 'accepted' AND r.refunded_at IS NULL AND r.profit_settled IS NOT TRUE")} AS pending_customer_withdraw_profit,
            ${accountProfitSum('merchant_wallet_requests', "r.type = 'withdraw' AND r.status = 'accepted' AND r.profit_settled = FALSE")} AS pending_merchant_withdraw_profit,
            ${accountProfitSum('corepay_requests', "r.type = 'deposit' AND r.status = 'accepted' AND r.profit_settled = TRUE")} AS customer_deposit_profit,
            ${accountProfitSum('corepay_requests', "r.type = 'deposit' AND r.status = 'accepted' AND r.profit_settled IS NOT TRUE")} AS pending_customer_deposit_profit,
            ${accountProfitSum('corepay_requests', "r.type = 'deposit' AND r.status = 'accepted'")} AS total_customer_deposit_profit,
            COALESCE((SELECT SUM(profit_amount) FROM agent_wallet_requests
                      WHERE agent_id = $1 AND type = 'deposit' AND status = 'accepted'), 0) AS wallet_deposit_profit,
            ${accountProfitSum('merchant_wallet_requests', "r.type = 'deposit' AND r.status = 'accepted' AND COALESCE(r.profit_settled, TRUE) = TRUE")} AS merchant_deposit_profit,
            ${accountProfitSum('merchant_wallet_requests', "r.type = 'withdraw' AND r.status = 'accepted' AND COALESCE(r.profit_settled, TRUE) = TRUE")} AS merchant_withdraw_profit,
            COALESCE((SELECT SUM(agent_profit) FROM agent_child_profit_ledger
                      WHERE agent_id = $1), 0) AS child_user_profit,
            COALESCE((SELECT SUM(amount) FROM agent_wallet_requests
                      WHERE agent_id = $1 AND type = 'withdraw' AND profit_withdrawal = TRUE
                        AND status IN ('pending', 'accepted') AND id <> COALESCE($2::bigint, -1)), 0)
                + COALESCE((SELECT SUM(amount) FROM agent_profit_payout_requests
                      WHERE agent_id = $1 AND status IN ('pending', 'accepted')
                            AND id <> COALESCE($3::bigint, -1)), 0) AS committed_profit_withdrawals,
                COALESCE((SELECT SUM(amount) FROM agent_wallet_requests
                          WHERE agent_id = $1 AND type = 'withdraw' AND status = 'pending'
                            AND EXISTS (SELECT 1 FROM users
                                WHERE id = $1 AND role = 'own_shop')
                            AND id <> COALESCE($2::bigint, -1)), 0)
                    + COALESCE((SELECT SUM(amount) FROM agent_profit_payout_requests
                          WHERE agent_id = $1 AND status = 'pending'
                            AND id <> COALESCE($3::bigint, -1)), 0) AS pending_wallet_withdrawals`,
        [agentId, excludeWithdrawalId, excludeProfitPayoutId]
    );
    const profits = profitResult.rows[0];
    const walletResult = await executor.query(
        `SELECT balance, role FROM users
         WHERE id = $1 AND role IN ('master_agent', 'own_shop', 'agent')`,
        [agentId]
    );
    const wallet = walletResult.rows[0];
    if (!wallet) throw new Error('Agent account not found');
    const customerWithdrawalProfit = Math.round((
        (Number(profits.customer_withdraw_profit) || 0) +
        (Number(profits.merchant_withdraw_profit) || 0)
    ) * 100) / 100;
    const customerDepositProfit = Math.round((Number(profits.customer_deposit_profit) || 0) * 100) / 100;
    const pendingCustomerDepositProfit =
        Math.round((Number(profits.pending_customer_deposit_profit) || 0) * 100) / 100;
    const pendingCustomerWithdrawalProfit = Math.round((
        (Number(profits.pending_customer_withdraw_profit) || 0) +
        (Number(profits.pending_merchant_withdraw_profit) || 0)
    ) * 100) / 100;
    const walletDepositProfit = Math.round((
        (Number(profits.wallet_deposit_profit) || 0) +
        (Number(profits.merchant_deposit_profit) || 0)
    ) * 100) / 100;
    const childUserProfit = Number(profits.child_user_profit) || 0;
    const depositProfitEarned = Math.round((customerDepositProfit + walletDepositProfit) * 100) / 100;
    const totalProfitEarned = Math.round((customerWithdrawalProfit + depositProfitEarned + childUserProfit) * 100) / 100;
    const committedProfitWithdrawals = Number(profits.committed_profit_withdrawals) || 0;
    const pendingWalletWithdrawals = Number(profits.pending_wallet_withdrawals) || 0;
    const balance = Number(wallet.balance) || 0;
    const availableProfit = Math.round(Math.max(0, Math.min(balance, totalProfitEarned - committedProfitWithdrawals)) * 100) / 100;
    const availableWalletBalance = Math.round(Math.max(0, balance - pendingWalletWithdrawals) * 100) / 100;
    return {
        role: wallet.role,
        balance,
        customerWithdrawalProfit,
        pendingCustomerWithdrawalProfit,
        customerDepositProfit,
        pendingCustomerDepositProfit,
        totalCustomerDepositProfit: Math.round(
            (Number(profits.total_customer_deposit_profit) || 0) * 100
        ) / 100,
        walletDepositProfit,
        depositProfitEarned,
        childUserProfit,
        totalProfitEarned,
        committedProfitWithdrawals,
        availableProfit,
        pendingWalletWithdrawals,
        availableWalletBalance
    };
}

async function getAgentWithdrawalAvailability(
    agentId,
    executor = pool,
    excludeWalletRequestId = null,
    excludeProfitPayoutId = null
) {
    await ready;
    await require('./agent-child-store').ensureSchema();
    const result = await executor.query(
        `WITH policy AS (
            SELECT COALESCE((
                SELECT withdrawal_availability_period
                FROM agent_profit_settings
                WHERE agent_id = CASE
                    WHEN (SELECT role FROM users WHERE id = $1) = 'agent'
                         AND COALESCE((
                             SELECT apply_all FROM agent_child_profit_share_settings WHERE child_agent_id = 0
                         ), FALSE)
                    THEN 0
                    ELSE $1
                END
            ), 'none') AS period
        ), bounds AS (
            SELECT period,
                CASE period
                    WHEN 'daily' THEN date_trunc('day', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        AT TIME ZONE 'Africa/Addis_Ababa'
                    WHEN 'weekly' THEN date_trunc('week', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        AT TIME ZONE 'Africa/Addis_Ababa'
                    WHEN 'monthly' THEN date_trunc('month', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        AT TIME ZONE 'Africa/Addis_Ababa'
                    ELSE NULL
                END AS period_start,
                CASE period
                    WHEN 'daily' THEN (date_trunc('day', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        + INTERVAL '1 day') AT TIME ZONE 'Africa/Addis_Ababa'
                    WHEN 'weekly' THEN (date_trunc('week', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        + INTERVAL '1 week') AT TIME ZONE 'Africa/Addis_Ababa'
                    WHEN 'monthly' THEN (date_trunc('month', NOW() AT TIME ZONE 'Africa/Addis_Ababa')
                        + INTERVAL '1 month') AT TIME ZONE 'Africa/Addis_Ababa'
                    ELSE NULL
                END AS next_available_at
            FROM policy
        )
        SELECT period, next_available_at,
            (EXISTS (SELECT 1 FROM agent_wallet_requests
                WHERE agent_id = $1 AND type = 'withdraw' AND status = 'pending'
                  AND id <> COALESCE($2::bigint, -1))
             OR EXISTS (SELECT 1 FROM agent_profit_payout_requests
                WHERE agent_id = $1 AND status = 'pending'
                  AND id <> COALESCE($3::bigint, -1))) AS has_pending,
            (period <> 'none' AND (
                EXISTS (SELECT 1 FROM agent_wallet_requests
                    WHERE agent_id = $1 AND type = 'withdraw' AND status = 'accepted'
                      AND updated_at >= bounds.period_start)
                OR EXISTS (SELECT 1 FROM agent_profit_payout_requests
                    WHERE agent_id = $1 AND status = 'accepted'
                      AND updated_at >= bounds.period_start)
            )) AS used
        FROM bounds`,
        [agentId, excludeWalletRequestId, excludeProfitPayoutId]
    );
    const row = result.rows[0];
    if (!row) throw new Error('Could not determine account withdrawal availability');
    const period = row.period || 'none';
    const pending = row.has_pending === true;
    const used = row.used === true;
    return {
        period,
        available: period === 'none' || (!pending && !used),
        pending,
        used,
        nextAvailableAt: used ? row.next_available_at : null
    };
}

function withdrawalAvailabilityError(availability) {
    if (availability.pending) {
        return new Error('A withdrawal request is already pending for this account.');
    }
    const periodName = {
        daily: 'calendar day',
        weekly: 'calendar week',
        monthly: 'calendar month'
    }[availability.period] || 'configured period';
    return new Error(
        `Root allows one withdrawal per ${periodName}. Try again after the current period ends.`
    );
}

async function createAgentWalletRequest(input) {
    await ready;
    if (input.type === 'withdraw') {
        const client = await pool.connect();
        let transactionStarted = false;
        try {
            await client.query('BEGIN');
            transactionStarted = true;
            const agentResult = await client.query(
                `SELECT id, role FROM users
                 WHERE id = $1 AND role IN ('master_agent', 'own_shop', 'agent') FOR UPDATE`,
                [input.agentId]
            );
            if (!agentResult.rows[0]) throw new Error('Agent account not found');
            const availability = await getAgentWithdrawalAvailability(input.agentId, client);
            if (!availability.available) throw withdrawalAvailabilityError(availability);
            const summary = await getAgentEarnedProfitSummary(input.agentId, null, null, client);
            if (input.amount > summary.availableWalletBalance) {
                throw new Error(`Withdrawal exceeds the available wallet balance of ${summary.availableWalletBalance.toFixed(2)} ETB`);
            }
            if (input.profitWithdrawal && input.amount > summary.availableProfit) {
                throw new Error(`Withdrawal exceeds available earned profit of ${summary.availableProfit.toFixed(2)} ETB`);
            }
            const result = await client.query(
                `INSERT INTO agent_wallet_requests (
                    agent_id, type, amount, method, transaction_id, recipient_account, bank_name, account_holder,
                    receipt_mime, receipt_data, agent_message, profit_percent, profit_amount, profit_snapshot,
                    profit_withdrawal
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1::integer,$14)
                 RETURNING id`,
                [
                    input.agentId, input.type, input.amount, input.method, input.transactionId || '',
                    input.recipientAccount || '', input.bankName || '', input.accountHolder || '',
                    input.receiptMime || null, input.receiptData || null, input.agentMessage || '',
                    input.profitPercent || 0, input.profitAmount || 0, input.profitWithdrawal ? true : false
                ]
            );
            await client.query('COMMIT');
            transactionStarted = false;
            return Number(result.rows[0].id);
        } catch (error) {
            if (transactionStarted) {
                try {
                    await client.query('ROLLBACK');
                } catch (rollbackError) {
                    console.error('Agent withdrawal request rollback failed:', rollbackError.message);
                }
            }
            throw error;
        } finally {
            client.release();
        }
    }
    const result = await one(
        `INSERT INTO agent_wallet_requests (
            agent_id, type, amount, method, transaction_id, recipient_account, bank_name, account_holder,
            receipt_mime, receipt_data, agent_message, profit_percent, profit_amount, profit_snapshot,
            profit_withdrawal
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,1::integer,$14)
         RETURNING id`,
        [
            input.agentId, input.type, input.amount, input.method, input.transactionId || '',
            input.recipientAccount || '', input.bankName || '', input.accountHolder || '',
            input.receiptMime || null, input.receiptData || null, input.agentMessage || '',
            input.profitPercent || 0, input.profitAmount || 0, input.profitWithdrawal ? true : false
        ]
    );
    const requestId = Number(result.id);
    if (input.type === 'deposit') {
        try {
            await paymentVerification.queueVerifyEtVerification({
                sourceType: 'agent_wallet',
                sourceRequestId: requestId,
                transactionId: input.transactionId,
                provider: input.method,
                settlementAccount: input.recipientAccount,
                accountNumber: input.accountNumber,
                senderAccount: input.senderAccount,
                phone: input.phone || input.phoneNumber || input.senderPhone,
                senderPhone: input.senderPhone,
                receiptUrl: input.receiptUrl,
                sms: input.sms || input.rawMessage || '',
                rawMessage: input.rawMessage || input.sms || '',
                amount: input.amount
            });
        } catch (error) {
            console.error(`[PAYMENT VERIFY] Could not submit agent wallet request #${requestId}:`, error.message);
        }
    }
    return requestId;
}

async function listAgentWalletPayoutAccounts(agentId) {
    await ready;
    return all(
        `SELECT id, bank_name, account_holder, account_number
         FROM agent_wallet_payout_accounts
         WHERE agent_id = $1 ORDER BY created_at, id`,
        [agentId]
    );
}

async function listOwnShopPayoutRecipients() {
    await ready;
    return all(
        `SELECT u.id, u.username, u.fullname, u.phone,
                u.corepay_deposit_min_amount, u.corepay_deposit_max_amount,
                u.corepay_withdraw_min_amount, u.corepay_withdraw_max_amount,
                CASE WHEN p.agent_id IS NOT NULL THEN TRUE ELSE FALSE END AS is_online
         FROM users u
         LEFT JOIN corepay_agent_presence p
           ON p.agent_id = u.id AND p.last_seen >= NOW() - INTERVAL '75 seconds'
         WHERE u.role = 'own_shop'
           AND COALESCE(u.status, 'active') = 'active'
           AND COALESCE(u.corepay_visible, TRUE) = TRUE
         ORDER BY u.fullname, u.username`,
        []
    );
}

async function listAgentProfitPayoutRequests(agentId, role, options = {}) {
    await ready;
    const filter = role === 'own_shop'
        ? 'r.own_shop_id = $1'
        : role === 'master_agent_review'
            ? `r.own_shop_id = $1 AND EXISTS (
                SELECT 1 FROM users child
                WHERE child.id = r.agent_id AND child.role = 'agent' AND child.parent_agent_id = $1)`
            : role === 'master_agent'
                ? `(r.agent_id = $1 OR (r.own_shop_id = $1 AND EXISTS (
                    SELECT 1 FROM users child
                    WHERE child.id = r.agent_id AND child.role = 'agent' AND child.parent_agent_id = $1)))`
            : 'r.agent_id = $1';
    const pageSize = Math.min(100, Math.max(1, Number(options.pageSize) || 50));
    const page = Math.max(1, Number(options.page) || 1);
    const offset = (page - 1) * pageSize;
    const from = options.from || null;
    const to = options.to || null;
    const requests = await all(
        `SELECT r.*, requester.role AS agent_role, requester.parent_agent_id AS requester_parent_agent_id,
                requester.username AS agent_username,
                requester.fullname AS agent_full_name, requester.phone AS agent_phone,
                shop.username AS own_shop_username, shop.fullname AS own_shop_full_name
         FROM agent_profit_payout_requests r
         JOIN users requester ON requester.id = r.agent_id
         JOIN users shop ON shop.id = r.own_shop_id
         WHERE ${filter}
           AND ($2::timestamptz IS NULL OR r.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR r.created_at < $3::timestamptz)
         ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
                  r.created_at DESC, r.id DESC
         LIMIT $4 OFFSET $5`,
        [agentId, from, to, pageSize, offset]
    );
    const countResult = await one(
        `SELECT COUNT(*)::bigint AS total
         FROM agent_profit_payout_requests r
         WHERE ${filter}
           AND ($2::timestamptz IS NULL OR r.created_at >= $2::timestamptz)
           AND ($3::timestamptz IS NULL OR r.created_at < $3::timestamptz)`,
        [agentId, from, to]
    );
    const total = Number(countResult?.total) || 0;
    return {
        requests,
        page,
        pageSize,
        total,
        totalPages: Math.max(1, Math.ceil(total / pageSize))
    };
}

async function createAgentProfitPayoutRequest(input) {
    await ready;
    if (!Number.isSafeInteger(input.ownShopId) || input.ownShopId < 1 ||
        !Number.isFinite(input.amount) || input.amount < 10 || input.amount > 1_000_000 ||
        Math.round(input.amount * 100) !== input.amount * 100 ||
        !['telebirr', 'cbe', 'ebirr', 'bank'].includes(input.method)) {
        throw new Error('Invalid agent wallet withdrawal request');
    }
    await settlePendingCorepayProfits();
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const accountIds = [Number(input.agentId), Number(input.ownShopId)].sort((left, right) => left - right);
        const accountsResult = await client.query(
            `SELECT u.id, u.role, u.parent_agent_id, u.balance, COALESCE(u.status, 'active') AS status,
                    COALESCE(u.corepay_visible, TRUE) AS corepay_visible,
                    p.agent_id AS online_agent_id
             FROM users u
             LEFT JOIN corepay_agent_presence p
               ON p.agent_id = u.id AND p.last_seen >= NOW() - INTERVAL '75 seconds'
             WHERE u.id = ANY($1::bigint[])
             ORDER BY u.id FOR UPDATE OF u`,
            [accountIds]
        );
        const accounts = new Map(accountsResult.rows.map(account => [String(account.id), account]));
        const account = accounts.get(String(input.agentId));
        if (!account || !['master_agent', 'agent'].includes(account.role) || account.status !== 'active') {
            throw new Error('Only active Master Agent or Child Agent accounts can request a COREPAY withdrawal');
        }
        const recipient = accounts.get(String(input.ownShopId));
        const validRecipient = account.role === 'master_agent'
            ? recipient && recipient.role === 'own_shop' && recipient.corepay_visible === true
            : recipient && recipient.role === 'master_agent' &&
                Number(account.parent_agent_id) === Number(recipient.id);
        if (!recipient || !validRecipient || recipient.status !== 'active') {
            throw new Error('Selected reviewer account is no longer available');
        }
        const withdrawalAvailability = await getAgentWithdrawalAvailability(input.agentId, client);
        if (!withdrawalAvailability.available) {
            throw withdrawalAvailabilityError(withdrawalAvailability);
        }
        const walletSummary = await getAgentEarnedProfitSummary(input.agentId, null, null, client);
        const availableWithdrawalAmount = account.role === 'agent'
            ? walletSummary.availableProfit
            : walletSummary.availableWalletBalance;
        if (input.amount > availableWithdrawalAmount) {
            const balanceDescription = account.role === 'agent'
                ? 'available earned profit'
                : 'available wallet balance';
            throw new Error(`Request exceeds your ${balanceDescription} of ${availableWithdrawalAmount.toFixed(2)} ETB`);
        }
        const insertResult = await client.query(
            `INSERT INTO agent_profit_payout_requests
                (agent_id, own_shop_id, amount, method, bank_name, account_holder, account_number)
             VALUES ($1, $2, $3, $4, $5, $6, $7)
             RETURNING id, status, amount, created_at`,
            [
                input.agentId, input.ownShopId, input.amount, input.method,
                input.bankName || '', input.accountHolder || '', input.accountNumber || ''
            ]
        );
        await client.query('COMMIT');
        return insertResult.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Agent profit payout creation rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function reviewAgentProfitPayoutRequest(id, reviewerId, decision, reviewerName = '') {
    await ready;
    if (!['accept', 'reject'].includes(decision)) {
        throw new Error('Choose a valid payout decision');
    }
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(
            `SELECT * FROM agent_profit_payout_requests
             WHERE id = $1 AND own_shop_id = $2 FOR UPDATE`,
            [id, reviewerId]
        );
        const request = requestResult.rows[0];
        if (!request) throw new Error('Profit payout request not found');
        if (request.status !== 'pending') throw new Error('This profit payout request has already been reviewed');
        let balanceBefore = null;
        let balanceAfter = null;
        let ownShopBalanceBefore = null;
        let ownShopBalanceAfter = null;
        if (decision === 'accept') {
            const accountIds = [Number(request.agent_id), Number(reviewerId)].sort((left, right) => left - right);
            const accountsResult = await client.query(
                `SELECT id, role, parent_agent_id, balance, COALESCE(status, 'active') AS status
                 FROM users WHERE id = ANY($1::bigint[]) ORDER BY id FOR UPDATE`,
                [accountIds]
            );
            const accounts = new Map(accountsResult.rows.map(account => [String(account.id), account]));
            const senderAgent = accounts.get(String(request.agent_id));
            const recipient = accounts.get(String(reviewerId));
            const isMasterToShop = senderAgent && senderAgent.role === 'master_agent' &&
                recipient && recipient.role === 'own_shop';
            const isChildToMaster = senderAgent && senderAgent.role === 'agent' &&
                recipient && recipient.role === 'master_agent' &&
                Number(senderAgent.parent_agent_id) === Number(recipient.id);
            if (!senderAgent || senderAgent.status !== 'active' ||
                !recipient || recipient.status !== 'active' ||
                (!isMasterToShop && !isChildToMaster)) {
                throw new Error('The withdrawal requester or assigned reviewer is unavailable');
            }
            const withdrawalAvailability = await getAgentWithdrawalAvailability(
                request.agent_id, client, null, request.id
            );
            if (!withdrawalAvailability.available) {
                throw withdrawalAvailabilityError(withdrawalAvailability);
            }
            const walletSummary = await getAgentEarnedProfitSummary(request.agent_id, null, request.id, client);
            const amount = Number(request.amount);
            const availableWithdrawalAmount = senderAgent.role === 'agent'
                ? walletSummary.availableProfit
                : walletSummary.availableWalletBalance;
            if (amount > availableWithdrawalAmount) {
                const balanceDescription = senderAgent.role === 'agent'
                    ? 'available earned profit'
                    : 'available wallet balance';
                throw new Error(`The requesting agent no longer has sufficient ${balanceDescription} for this payout`);
            }
            balanceBefore = Number(senderAgent.balance) || 0;
            ownShopBalanceBefore = Number(recipient.balance) || 0;
            const debitResult = await client.query(
                `UPDATE users
                 SET balance = ROUND((COALESCE(balance, 0)::numeric - $1::numeric), 2)::double precision,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2::bigint AND role = $3::text
                   AND COALESCE(status, 'active') = 'active'
                   AND COALESCE(balance, 0)::numeric >= $1::numeric
                 RETURNING balance`,
                [amount, request.agent_id, senderAgent.role]
            );
            if (!debitResult.rows[0]) throw new Error('The requesting agent wallet balance is no longer sufficient');
            const creditResult = await client.query(
                `UPDATE users
                 SET balance = ROUND((COALESCE(balance, 0)::numeric + $1::numeric), 2)::double precision,
                     updated_at = CURRENT_TIMESTAMP
                 WHERE id = $2::bigint AND role = $3::text
                   AND COALESCE(status, 'active') = 'active'
                 RETURNING balance`,
                [amount, reviewerId, recipient.role]
            );
            if (!creditResult.rows[0]) throw new Error('Reviewer account is unavailable');
            balanceAfter = Number(debitResult.rows[0].balance);
            ownShopBalanceAfter = Number(creditResult.rows[0].balance);
        } else {
            const shopResult = await client.query(
                `SELECT reviewer.id
                 FROM users reviewer
                 JOIN users requester ON requester.id = $2::bigint
                 WHERE reviewer.id = $1::bigint
                 AND COALESCE(reviewer.status, 'active') = 'active'
                 AND ((requester.role = 'master_agent' AND reviewer.role = 'own_shop')
                   OR (requester.role = 'agent' AND reviewer.role = 'master_agent'
                       AND requester.parent_agent_id = reviewer.id))`,
                [reviewerId, request.agent_id]
            );
            if (!shopResult.rows[0]) throw new Error('Assigned reviewer account is unavailable');
        }
        const status = decision === 'accept' ? 'accepted' : 'rejected';
        const updatedResult = await client.query(
            `UPDATE agent_profit_payout_requests
             SET status = $1, reviewed_by = $2, review_message = $3,
                 balance_before = $4, balance_after = $5,
                 own_shop_balance_before = $6, own_shop_balance_after = $7,
                 updated_at = CURRENT_TIMESTAMP
             WHERE id = $8 AND status = 'pending'
             RETURNING *`,
            [status, reviewerName, decision === 'accept'
                ? 'Withdrawal approved and transferred to the assigned reviewer wallet'
                : 'Rejected by the assigned reviewer',
            balanceBefore, balanceAfter, ownShopBalanceBefore, ownShopBalanceAfter, id]
        );
        if (!updatedResult.rows[0]) throw new Error('This profit payout request has already been reviewed');
        await client.query('COMMIT');
        return updatedResult.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Agent profit payout review rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

async function getAgentWalletPayoutAccount(id, agentId) {
    await ready;
    return one(
        `SELECT id, bank_name, account_holder, account_number
         FROM agent_wallet_payout_accounts
         WHERE id = $1 AND agent_id = $2`,
        [id, agentId]
    );
}

async function createAgentWalletPayoutAccount(input) {
    await ready;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const owner = await client.query(
            'SELECT id FROM users WHERE id = $1::bigint FOR UPDATE',
            [input.agentId]
        );
        if (!owner.rows[0]) throw new Error(`Agent ${input.agentId} was not found`);

        const existingResult = await client.query(
            `SELECT id, bank_name, account_holder, account_number
             FROM agent_wallet_payout_accounts
             WHERE agent_id = $1 ORDER BY created_at, id`,
            [input.agentId]
        );
        const existing = existingResult.rows.find(account =>
            account.bank_name === input.bankName &&
            account.account_holder === input.accountHolder &&
            account.account_number === input.accountNumber
        );
        if (existing) {
            await client.query('COMMIT');
            return { account: existing, created: false };
        }
        if (existingResult.rows.length) {
            await client.query('COMMIT');
            return { account: existingResult.rows[0], created: false, limitReached: true };
        }

        const inserted = await client.query(
            `INSERT INTO agent_wallet_payout_accounts
             (agent_id, bank_name, account_holder, account_number)
             VALUES ($1,$2,$3,$4)
             ON CONFLICT (agent_id, bank_name, account_holder, account_number) DO NOTHING
             RETURNING id`,
            [input.agentId, input.bankName, input.accountHolder, input.accountNumber]
        );
        const insertedId = inserted.rows[0] && inserted.rows[0].id;
        const accountResult = insertedId
            ? await client.query(
                `SELECT id, bank_name, account_holder, account_number
                 FROM agent_wallet_payout_accounts
                 WHERE id = $1 AND agent_id = $2`,
                [insertedId, input.agentId]
            )
            : await client.query(
                `SELECT id, bank_name, account_holder, account_number
                 FROM agent_wallet_payout_accounts
                 WHERE agent_id = $1 AND bank_name = $2
                   AND account_holder = $3 AND account_number = $4
                 ORDER BY created_at, id LIMIT 1`,
                [input.agentId, input.bankName, input.accountHolder, input.accountNumber]
            );
        if (!accountResult.rows[0]) throw new Error('Could not load the saved wallet payout account');
        await client.query('COMMIT');
        return { account: accountResult.rows[0], created: Boolean(insertedId) };
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
}

async function deleteAgentWalletPayoutAccount(id, agentId) {
    await ready;
    const result = await run(
        'DELETE FROM agent_wallet_payout_accounts WHERE id = $1 AND agent_id = $2',
        [id, agentId]
    );
    return result.changes === 1;
}

async function updateAgentWalletPayoutAccount(id, agentId, input) {
    await ready;
    const result = await run(
        `UPDATE agent_wallet_payout_accounts
         SET bank_name = $1, account_holder = $2, account_number = $3
         WHERE id = $4 AND agent_id = $5
         RETURNING id, bank_name, account_holder, account_number`,
        [input.bankName, input.accountHolder, input.accountNumber, id, agentId]
    );
    return result.rows[0];
}

async function getAgentWalletReceipt(id) {
    await ready;
    return one('SELECT receipt_mime, receipt_data FROM agent_wallet_requests WHERE id = $1', [id]);
}

async function getAgentProfitSettings(agentId, executor = pool) {
    await ready;
    const result = await executor.query(
        `SELECT u.role,
                COALESCE(NULLIF(own.deposit_profit_percent, 0),
                    CASE WHEN u.role = 'agent' THEN master.deposit_profit_percent ELSE NULL END, 0) AS deposit_profit_percent,
                COALESCE(NULLIF(own.corepay_customer_deposit_profit_percent, 0),
                    CASE WHEN u.role = 'agent' THEN master.corepay_customer_deposit_profit_percent ELSE NULL END, 0) AS corepay_customer_deposit_profit_percent,
                COALESCE(NULLIF(own.withdraw_profit_percent, 0),
                    CASE WHEN u.role = 'agent' THEN master.withdraw_profit_percent ELSE NULL END, 0) AS withdraw_profit_percent,
                COALESCE(NULLIF(own.merchant_deposit_profit_percent, 0),
                    CASE WHEN u.role = 'agent' THEN master.merchant_deposit_profit_percent ELSE NULL END, 0) AS merchant_deposit_profit_percent,
                COALESCE(NULLIF(own.merchant_withdraw_profit_percent, 0),
                    CASE WHEN u.role = 'agent' THEN master.merchant_withdraw_profit_percent ELSE NULL END, 0) AS merchant_withdraw_profit_percent,
                master.corepay_customer_deposit_profit_percent AS master_corepay_customer_deposit_profit_percent,
                master.withdraw_profit_percent AS master_withdraw_profit_percent,
                master.merchant_deposit_profit_percent AS master_merchant_deposit_profit_percent,
                master.merchant_withdraw_profit_percent AS master_merchant_withdraw_profit_percent,
                COALESCE(own.withdrawal_availability_period,
                    CASE WHEN u.role = 'agent' THEN master.withdrawal_availability_period ELSE NULL END, 'none') AS withdrawal_availability_period
         FROM users u
         LEFT JOIN agent_profit_settings own ON own.agent_id = u.id
         LEFT JOIN users parent ON parent.id = u.parent_agent_id AND u.role = 'agent'
         LEFT JOIN agent_profit_settings master ON master.agent_id = parent.id
         WHERE u.id = $1`,
        [agentId]
    );
    const settings = result.rows[0];
    let childShareSettings = null;
    if (settings?.role === 'agent') {
        const childStore = require('./agent-child-store');
        const [globalShareSettings, ownShareSettings] = await Promise.all([
            childStore.getChildAgentProfitShareSettings(0),
            childStore.getChildAgentProfitShareSettings(agentId)
        ]);
        childShareSettings = globalShareSettings.apply_all === true
            ? globalShareSettings
            : ownShareSettings;
    }
    return {
        agentId: Number(agentId),
        depositProfitPercent: Number(settings?.deposit_profit_percent) || 0,
        customerDepositProfitPercent: settings?.role === 'agent' && childShareSettings?.deposit_enabled === true
            ? Number(settings.master_corepay_customer_deposit_profit_percent) || 0
            : Number(settings?.corepay_customer_deposit_profit_percent) || 0,
        withdrawProfitPercent: settings?.role === 'agent' && childShareSettings?.withdraw_enabled === true
            ? Number(settings.master_withdraw_profit_percent) || 0
            : Number(settings?.withdraw_profit_percent) || 0,
        merchantDepositProfitPercent: settings?.role === 'agent' && childShareSettings?.deposit_enabled === true
            ? Number(settings.master_merchant_deposit_profit_percent) || 0
            : Number(settings?.merchant_deposit_profit_percent) || 0,
        merchantWithdrawProfitPercent: settings?.role === 'agent' && childShareSettings?.withdraw_enabled === true
            ? Number(settings.master_merchant_withdraw_profit_percent) || 0
            : Number(settings?.merchant_withdraw_profit_percent) || 0,
        childAgentDepositShareEnabled: childShareSettings?.deposit_enabled === true,
        childAgentDepositSharePercent: Number(childShareSettings?.deposit_share_percent) || 0,
        childAgentWithdrawShareEnabled: childShareSettings?.withdraw_enabled === true,
        childAgentWithdrawSharePercent: Number(childShareSettings?.withdraw_share_percent) || 0,
        withdrawalAvailabilityPeriod: settings?.withdrawal_availability_period || 'none'
    };
}

async function setAgentProfitSettings(
    agentId,
    depositProfitPercent,
    withdrawProfitPercent,
    updatedBy,
    merchantDepositProfitPercent = null,
    merchantWithdrawProfitPercent = null,
    customerDepositProfitPercent = null,
    withdrawalAvailabilityPeriod = null
) {
    await ready;
    await run(
        `INSERT INTO agent_profit_settings
         (agent_id, deposit_profit_percent, corepay_customer_deposit_profit_percent,
          withdraw_profit_percent, updated_by,
          merchant_deposit_profit_percent, merchant_withdraw_profit_percent,
          withdrawal_availability_period, updated_at)
         VALUES ($1::bigint,$2::numeric,COALESCE($7::numeric,0),$3::numeric,$4::text,
                 COALESCE($5::numeric,0),COALESCE($6::numeric,0),COALESCE($8::text,'none'),CURRENT_TIMESTAMP)
         ON CONFLICT (agent_id) DO UPDATE SET
            deposit_profit_percent = EXCLUDED.deposit_profit_percent,
            withdraw_profit_percent = EXCLUDED.withdraw_profit_percent,
            updated_by = EXCLUDED.updated_by,
            corepay_customer_deposit_profit_percent = COALESCE($7::numeric, agent_profit_settings.corepay_customer_deposit_profit_percent),
            merchant_deposit_profit_percent = COALESCE($5::numeric, agent_profit_settings.merchant_deposit_profit_percent),
            merchant_withdraw_profit_percent = COALESCE($6::numeric, agent_profit_settings.merchant_withdraw_profit_percent),
            withdrawal_availability_period = COALESCE($8::text, agent_profit_settings.withdrawal_availability_period),
            updated_at = CURRENT_TIMESTAMP`,
        [agentId, depositProfitPercent, withdrawProfitPercent, updatedBy,
            merchantDepositProfitPercent, merchantWithdrawProfitPercent, customerDepositProfitPercent,
            withdrawalAvailabilityPeriod]
    );
    return getAgentProfitSettings(agentId);
}

async function setAgentMerchantProfitSettings(
    agentId,
    merchantDepositProfitPercent,
    merchantWithdrawProfitPercent,
    updatedBy
) {
    await ready;
    await run(
        `INSERT INTO agent_profit_settings
         (agent_id, merchant_deposit_profit_percent, merchant_withdraw_profit_percent, updated_by, updated_at)
         VALUES ($1::bigint, $2::numeric, $3::numeric, $4::text, CURRENT_TIMESTAMP)
         ON CONFLICT (agent_id) DO UPDATE SET
            merchant_deposit_profit_percent = EXCLUDED.merchant_deposit_profit_percent,
            merchant_withdraw_profit_percent = EXCLUDED.merchant_withdraw_profit_percent,
            updated_by = EXCLUDED.updated_by,
            updated_at = CURRENT_TIMESTAMP`,
        [agentId, merchantDepositProfitPercent, merchantWithdrawProfitPercent, updatedBy]
    );
    return getAgentProfitSettings(agentId);
}

async function setAgentWithdrawalAvailabilityPeriod(agentId, period, updatedBy, executor = pool) {
    await ready;
    await executor.query(
        `INSERT INTO agent_profit_settings
         (agent_id, withdrawal_availability_period, updated_by, updated_at)
         VALUES ($1::bigint, $2::text, $3::text, CURRENT_TIMESTAMP)
         ON CONFLICT (agent_id) DO UPDATE SET
            withdrawal_availability_period = EXCLUDED.withdrawal_availability_period,
            updated_by = EXCLUDED.updated_by,
            updated_at = CURRENT_TIMESTAMP`,
        [agentId, period, updatedBy]
    );
    return getAgentProfitSettings(agentId, executor);
}

async function deleteAgentWalletRequest(id) {
    await ready;
    const result = await run(
        `DELETE FROM agent_wallet_requests
         WHERE id = $1 AND status IN ('pending', 'rejected')`,
        [id]
    );
    return result.changes;
}

async function reviewAgentWalletRequest(id, admin, decision, message = '', verifiedPayment = null) {
    await ready;
    if (!['accept', 'reject'].includes(decision)) throw new Error('Choose accept or reject');
    const client = await pool.connect();
    let transactionStarted = false;
    try {
        await client.query('BEGIN');
        transactionStarted = true;
        const requestResult = await client.query(
            'SELECT * FROM agent_wallet_requests WHERE id = $1 FOR UPDATE',
            [id]
        );
        const request = requestResult.rows[0];
        if (!request) throw new Error('Agent wallet request not found');
        if (request.status !== 'pending') throw new Error('This wallet request has already been reviewed');

        if (decision === 'accept') {
            if (request.type === 'deposit') {
                const duplicateReceipt =
                    await paymentVerification.rejectDuplicateReceiptBeforeManualApproval(
                        client,
                        'agent_wallet',
                        Number(request.id),
                        request.transaction_id,
                        admin.username || 'Finance'
                    );
                if (duplicateReceipt) {
                    const rejected = await client.query(
                        'SELECT * FROM agent_wallet_requests WHERE id = $1::bigint',
                        [id]
                    );
                    await client.query('COMMIT');
                    transactionStarted = false;
                    return rejected.rows[0];
                }
                if (verifiedPayment) {
                    await recordVerifyEtDeposit(client, 'agent_wallet', request, verifiedPayment);
                }
            }
            const agentResult = await client.query(
                `SELECT id, username, balance, role FROM users
                 WHERE id = $1 AND role IN ('master_agent', 'own_shop', 'agent') FOR UPDATE`,
                [request.agent_id]
            );
            const agent = agentResult.rows[0];
            if (!agent) throw new Error('Agent account no longer exists');
            if (request.type === 'withdraw' && agent.role === 'master_agent') {
                throw new Error(
                    'Master Agent withdrawals must be approved through the selected Own Shop COREPAY transfer request'
                );
            }
            const oldBalance = Number(agent.balance) || 0;
            const amount = Number(request.amount);
            if (request.type === 'withdraw' && oldBalance < amount) {
                throw new Error('Agent wallet balance is no longer sufficient for this withdrawal');
            }
            if (request.type === 'withdraw') {
                const withdrawalAvailability = await getAgentWithdrawalAvailability(
                    agent.id, client, request.id
                );
                if (!withdrawalAvailability.available) {
                    throw withdrawalAvailabilityError(withdrawalAvailability);
                }
            }
            if (request.type === 'withdraw' && request.profit_withdrawal === true) {
                const profitSummary = await getAgentEarnedProfitSummary(agent.id, request.id, null, client);
                if (amount > profitSummary.availableProfit) {
                    throw new Error(
                        `Profit withdrawal exceeds the agent's available earned profit of ${profitSummary.availableProfit.toFixed(2)} ETB`
                    );
                }
            }
            const profitAmount = request.type === 'deposit' ? Number(request.profit_amount) || 0 : 0;
            if (profitAmount > 0) {
                const poolResult = await client.query('SELECT balance FROM fund_pool WHERE id = 1 FOR UPDATE');
                const poolBalance = Number(poolResult.rows[0] && poolResult.rows[0].balance);
                if (!Number.isFinite(poolBalance)) {
                    throw new Error('The platform fund pool balance is unavailable or invalid');
                }
                const poolBalanceAfter = Math.round((poolBalance - profitAmount) * 100) / 100;
                await client.query(`UPDATE fund_pool SET balance = $1::numeric, updated_at = CURRENT_TIMESTAMP
                    WHERE id = 1`, [poolBalanceAfter]);
                await client.query(`INSERT INTO fund_ledger
                    (user_id, amount, pool_balance_after, kind, ref_table, ref_id, note)
                    VALUES ($1::bigint, $2::numeric, $3::numeric, 'agent_wallet_agent_profit',
                            'agent_wallet_requests', $4::bigint, $5::text)`,
                [request.agent_id, -profitAmount, poolBalanceAfter, request.id,
                    `Agent wallet deposit profit at ${Number(request.profit_percent) || 0}%`]);
            }
            const creditAmount = request.type === 'deposit' ? amount + profitAmount : -amount;
            const newBalance = Math.round((oldBalance + creditAmount) * 100) / 100;
            await client.query(
                'UPDATE users SET balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                [newBalance, agent.id]
            );
        }

        const update = await client.query(
            `UPDATE agent_wallet_requests
             SET status = $1, reviewed_by = $2, review_message = $3, updated_at = CURRENT_TIMESTAMP
             WHERE id = $4 AND status = 'pending'
             RETURNING *`,
            [
                decision === 'accept' ? 'accepted' : 'rejected',
                admin.username,
                message,
                id
            ]
        );
        if (!update.rows[0]) throw new Error('Wallet request changed while being reviewed');
        await client.query('COMMIT');
        transactionStarted = false;
        return update.rows[0];
    } catch (error) {
        if (transactionStarted) {
            try {
                await client.query('ROLLBACK');
            } catch (rollbackError) {
                console.error('Agent wallet review rollback failed:', rollbackError.message);
            }
        }
        throw error;
    } finally {
        client.release();
    }
}

ready.then(async () => {
    try {
        const [walletResult, merchantResult, corepayResult] = await Promise.all([
            settlePendingAgentWalletDepositProfits(),
            settlePendingMerchantProfits(),
            settlePendingCorepayProfits()
        ]);
        if (walletResult.settledCount > 0) {
            console.info(`Recorded ${walletResult.settledCount} previously credited agent-wallet profit payment(s), totaling ${walletResult.settledAmount.toFixed(2)} ETB.`);
        }
        if (merchantResult.settledCount > 0) {
            console.info(`Settled ${merchantResult.settledCount} deferred Merchant ID profit payment(s), totaling ${merchantResult.settledAmount.toFixed(2)} ETB.`);
        }
        if (corepayResult.settledCount > 0) {
            console.info(`Credited ${corepayResult.settledCount} previously pending COREPAY profit payment(s), totaling ${corepayResult.settledAmount.toFixed(2)} ETB.`);
        }
    } catch (error) {
        console.error('Could not settle deferred agent profit during startup:', error.message);
    }
});

module.exports = {
    db,
    ready,
    createAgentWalletRequest,
    createAgentWalletPayoutAccount,
    deleteAgentWalletPayoutAccount,
    updateAgentWalletPayoutAccount,
    createAgentCorepayPaymentAccount,
    createRequest,
    createAssignedCorepayRequest,
    createCorepayAssignment,
    countRequests,
    countAgentWalletRequests,
    deleteRequest,
    deleteAgentWalletRequest,
    getAgentWalletReceipt,
    getAgentWalletPayoutAccount,
    getAgentCorepayPaymentAccount,
    getAgentProfitSettings,
    getAgentEarnedProfitSummary,
    getAgentProfitPeriodSummary,
    getAgentWithdrawalAvailability,
    settlePendingAgentWalletDepositProfits,
    listOwnShopPayoutRecipients,
    listAgentProfitPayoutRequests,
    createAgentProfitPayoutRequest,
    reviewAgentProfitPayoutRequest,
    getAgentFinanceSummary,
    getAgentWalletRequestSummary,
    getOnlineAgents,
    getCorepayAssignment,
    getChildAgentShiftState,
    getMasterAgentCorepayAvailability,
    heartbeatMasterAgentCorepayAvailability,
    listChildAgentTeamSettings,
    listCorepayRecipientPaymentAccounts,
    setChildAgentShiftEnabled,
    setMasterAgentCorepayAvailability,
    balanceChildAgentShifts,
    updateChildAgentShiftSettings,
    getReceipt,
    getRequestParticipants,
    isAgentOnline,
    listRequestMessages,
    listCustomerRequests,
    listAgentWalletRequests,
    listAgentWalletPayoutAccounts,
    listAgentCorepayPaymentAccounts,
    updateAgentCorepayPaymentAccount,
    deleteAgentCorepayPaymentAccount,
    listRequests,
    reviewAgentWalletRequest,
    refundAcceptedWithdrawal,
    reviewRequest,
    addRequestMessage,
    setAgentProfitSettings,
    setAgentMerchantProfitSettings,
    setAgentWithdrawalAvailabilityPeriod,
    updateMessage,
    updateFinanceMessage,
    getMerchantById,
    merchantRequestsAvailable,
    ensureMerchantIdForOwner,
    createMerchantRequest,
    listMerchantRequests,
    reviewMerchantRequest,
    settlePendingMerchantProfits,
    settlePendingCorepayProfits,
    settlePendingCorepayDepositProfits: settlePendingCorepayProfits
};
