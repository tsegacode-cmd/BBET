const express = require('express');
const authToken = require('./auth-token');

const BONUS_LEDGER_SOURCES = [
    { table: 'quiz_bonus_wallet_ledger', required: ['id', 'user_id', 'amount', 'created_at'] },
    { table: 'free_gift_wallet_ledger', required: ['id', 'user_id', 'reward_type', 'amount', 'created_at'] },
    { table: 'daily_gift_wallet_ledger', required: ['id', 'user_id', 'reward_type', 'amount', 'created_at'] },
    { table: 'bingo_bonus_wallet_ledger', required: ['id', 'user_id', 'reward_type', 'amount', 'created_at'] },
    { table: 'promo_code_wallet_ledger', required: ['id', 'user_id', 'reward_type', 'amount', 'created_at'] },
    { table: 'cashback_bonus_wallet_ledger', required: ['claim_id', 'user_id', 'amount', 'created_at'] },
    {
        table: 'first_deposit_bonus_claims',
        required: ['user_id', 'deposit_transaction_id', 'bonus_amount', 'created_at']
    },
    {
        table: 'referral_records',
        required: [
            'id', 'referrer_user_id', 'referred_user_id', 'referrer_reward',
            'referee_reward', 'reward_wallet', 'status', 'created_at', 'rewarded_at'
        ]
    }
];

function getAppUserId(req, res) {
    const token = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            const userId = claims && Number(claims.uid);
            if (error || !claims || !Number.isSafeInteger(userId) || userId <= 0 || claims.scope !== 'app') {
                res.status(401).json({ success: false, message: error || 'Sign in to view bonus earnings' });
                return resolve(null);
            }
            resolve(userId);
        });
    });
}

async function getTableColumns(db, table) {
    const result = await db.query(
        `SELECT column_name AS name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1`,
        [table]
    );
    return new Set((result.rows || []).map(column => column.name));
}

async function buildEarningsQueries(db, userId) {
    const tableResult = await db.query(
        `SELECT table_name AS name
         FROM information_schema.tables
         WHERE table_schema = 'public'
           AND table_name = ANY($1::text[])`,
        [BONUS_LEDGER_SOURCES.map(source => source.table)]
    );
    const names = new Set((tableResult.rows || []).map(row => row.name));
    const queries = [];

    for (const source of BONUS_LEDGER_SOURCES) {
        if (!names.has(source.table)) continue;
        const columns = await getTableColumns(db, source.table);
        const missing = source.required.filter(column => !columns.has(column));
        if (missing.length) {
            throw new Error(`Bonus earnings source ${source.table} is missing required columns: ${missing.join(', ')}`);
        }

        if (source.table === 'quiz_bonus_wallet_ledger') {
            const walletExpression = columns.has('wallet_type') ? "COALESCE(wallet_type, 'balance')" : "'balance'";
            queries.push({
                sql: `SELECT 'quiz-' || id AS id, 'Quiz Bonus' AS source, amount,
                             ${walletExpression} AS wallet_type,
                             created_at::timestamptz AS created_at
                      FROM quiz_bonus_wallet_ledger
                      WHERE user_id = $1::bigint AND amount > 0`,
                params: [userId]
            });
            continue;
        }

        if (source.table === 'referral_records') {
            queries.push({
                sql: `SELECT 'referrer-' || id AS id, 'Referral reward' AS source,
                             referrer_reward AS amount, reward_wallet AS wallet_type,
                             COALESCE(rewarded_at, created_at)::timestamptz AS created_at
                      FROM referral_records
                      WHERE referrer_user_id = $1::bigint AND status = 'rewarded'
                        AND referrer_reward > 0
                      UNION ALL
                      SELECT 'referred-' || id AS id, 'Referral signup reward' AS source,
                             referee_reward AS amount, reward_wallet AS wallet_type,
                             COALESCE(rewarded_at, created_at)::timestamptz AS created_at
                      FROM referral_records
                      WHERE referred_user_id = $2::bigint AND status = 'rewarded'
                        AND referee_reward > 0`,
                params: [userId, userId]
            });
            continue;
        }

        if (source.table === 'cashback_bonus_wallet_ledger') {
            queries.push({
                sql: `SELECT 'cashback-' || claim_id AS id, 'Cashback Bonus' AS source,
                             amount, 'balance' AS wallet_type,
                             created_at::timestamptz AS created_at
                      FROM cashback_bonus_wallet_ledger
                      WHERE user_id = $1::bigint AND amount > 0`,
                params: [userId]
            });
            continue;
        }

        if (source.table === 'first_deposit_bonus_claims') {
            queries.push({
                sql: `SELECT 'first-deposit-' || deposit_transaction_id AS id,
                             'First-deposit bonus' AS source, bonus_amount AS amount,
                             'bonus_balance' AS wallet_type, created_at::timestamptz AS created_at
                      FROM first_deposit_bonus_claims
                      WHERE user_id = $1::bigint AND bonus_amount > 0`,
                params: [userId]
            });
            continue;
        }

        const label = {
            free_gift_wallet_ledger: 'Free Gift',
            daily_gift_wallet_ledger: 'Daily Gift',
            bingo_bonus_wallet_ledger: 'Bingo Bonus',
            promo_code_wallet_ledger: 'Promo Code'
        }[source.table];
        queries.push({
            sql: `SELECT '${label}' || '-' || id AS id, '${label}' AS source, amount,
                         CASE WHEN LOWER(reward_type) IN ('bonus', 'bonus_balance')
                              THEN 'bonus_balance' ELSE 'balance' END AS wallet_type,
                         created_at::timestamptz AS created_at
                  FROM ${source.table}
                  WHERE user_id = $1::bigint AND amount > 0
                    AND LOWER(reward_type) IN ('bonus', 'bonus_balance', 'balance')`,
            params: [userId]
        });
    }
    return queries;
}

function createRouter(database) {
    const router = express.Router();

    router.get('/', async (req, res) => {
        const userId = await getAppUserId(req, res);
        if (!userId) return;

        const db = database || require('../database/db').db;
        const requestedPage = Number.parseInt(req.query.page, 10);
        const requestedLimit = Number.parseInt(req.query.limit, 10);
        const pageSize = Number.isSafeInteger(requestedLimit) && requestedLimit > 0
            ? Math.min(requestedLimit, 50)
            : 10;

        try {
            const queries = await buildEarningsQueries(db, userId);
            if (!queries.length) {
                return res.json({
                    success: true,
                    transactions: [],
                    pagination: { page: 1, limit: pageSize, total: 0, totalPages: 0 }
                });
            }
            let parameterOffset = 0;
            const unionSql = queries.map(query => {
                const sql = query.sql.replace(/\$(\d+)/g, (placeholder, number) =>
                    `$${Number(number) + parameterOffset}`);
                parameterOffset += query.params.length;
                return sql;
            }).join(' UNION ALL ');
            const params = queries.flatMap(query => query.params);
            const totalResult = await db.query(`SELECT COUNT(*) AS total FROM (${unionSql}) AS bonus_earnings`, params);
            const total = Number(totalResult.rows[0] && totalResult.rows[0].total) || 0;
            const totalPages = Math.ceil(total / pageSize);
            const page = Number.isSafeInteger(requestedPage) && requestedPage > 0
                ? Math.min(requestedPage, Math.max(totalPages, 1))
                : 1;
            const pageOffset = params.length;
            const transactionsResult = await db.query(`SELECT id, source, amount, wallet_type, created_at
                FROM (${unionSql}) AS bonus_earnings
                ORDER BY CAST(created_at AS TIMESTAMPTZ) DESC, id DESC
                LIMIT $${pageOffset + 1}::integer OFFSET $${pageOffset + 2}::integer`,
            [...params, pageSize, (page - 1) * pageSize]);

            res.json({
                success: true,
                transactions: transactionsResult.rows,
                pagination: { page, limit: pageSize, total, totalPages }
            });
        } catch (error) {
            console.error('Could not load player bonus earnings:', error.message);
            res.status(500).json({ success: false, message: 'Could not load bonus earnings' });
        }
    });

    return router;
}

const router = createRouter();
module.exports = router;
module.exports.createRouter = createRouter;
