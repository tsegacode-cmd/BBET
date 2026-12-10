const store = require('./corepay-store');

const RETENTION_DAYS = 15;
const RETENTION_INTERVAL_MS = 60 * 60 * 1000;
const categories = Object.freeze({
    root_balance: {
        table: 'requests',
        imageColumn: 'receipt_image',
        mimeColumn: null,
        storedCondition: "r.receipt_image IS NOT NULL AND r.receipt_image <> ''",
        eligibleCondition: `r.status = 'approved'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: 'TRUE'
    },
    master_agent_corepay: {
        table: 'corepay_requests',
        imageColumn: 'receipt_data',
        mimeColumn: 'receipt_mime',
        storedCondition: 'r.receipt_data IS NOT NULL',
        eligibleCondition: `r.status = 'accepted'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: `r.cashier_id IS NULL AND EXISTS (
            SELECT 1 FROM users owner WHERE owner.id = r.agent_id AND owner.role = 'master_agent'
        )`
    },
    child_agent_corepay: {
        table: 'corepay_requests',
        imageColumn: 'receipt_data',
        mimeColumn: 'receipt_mime',
        storedCondition: 'r.receipt_data IS NOT NULL',
        eligibleCondition: `r.status = 'accepted'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: `r.cashier_id IS NULL AND EXISTS (
            SELECT 1 FROM users owner WHERE owner.id = r.agent_id AND owner.role = 'agent'
        )`
    },
    own_shop_corepay: {
        table: 'corepay_requests',
        imageColumn: 'receipt_data',
        mimeColumn: 'receipt_mime',
        storedCondition: 'r.receipt_data IS NOT NULL',
        eligibleCondition: `r.status = 'accepted'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: `r.cashier_id IS NULL AND EXISTS (
            SELECT 1 FROM users owner WHERE owner.id = r.agent_id AND owner.role = 'own_shop'
        )`
    },
    cashier_corepay: {
        table: 'corepay_requests',
        imageColumn: 'receipt_data',
        mimeColumn: 'receipt_mime',
        storedCondition: 'r.receipt_data IS NOT NULL',
        eligibleCondition: `r.status = 'accepted'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: 'r.cashier_id IS NOT NULL'
    },
    agent_wallet: {
        table: 'agent_wallet_requests',
        imageColumn: 'receipt_data',
        mimeColumn: 'receipt_mime',
        storedCondition: 'r.receipt_data IS NOT NULL',
        eligibleCondition: `r.status = 'accepted'
            AND r.updated_at IS NOT NULL
            AND r.updated_at <= CURRENT_TIMESTAMP - INTERVAL '${RETENTION_DAYS} days'`,
        categoryCondition: `EXISTS (
            SELECT 1 FROM users owner
            WHERE owner.id = r.agent_id AND owner.role IN ('master_agent', 'agent', 'own_shop')
        )`
    }
});

function getCategory(categoryKey) {
    return Object.prototype.hasOwnProperty.call(categories, categoryKey)
        ? categories[categoryKey]
        : null;
}

async function getCounts() {
    await store.ready;
    const counts = {};
    for (const [categoryKey, category] of Object.entries(categories)) {
        const result = await store.db.query(`
            SELECT
                COUNT(*) FILTER (WHERE ${category.storedCondition}) AS stored_count,
                COUNT(*) FILTER (
                    WHERE ${category.storedCondition}
                      AND ${category.eligibleCondition}
                      AND ${category.categoryCondition}
                ) AS eligible_count
            FROM ${category.table} AS r
            WHERE ${category.categoryCondition}
        `);
        counts[categoryKey] = {
            storedCount: Number(result.rows[0].stored_count) || 0,
            eligibleCount: Number(result.rows[0].eligible_count) || 0
        };
    }
    return counts;
}

async function deleteEligible(categoryKey) {
    await store.ready;
    const category = getCategory(categoryKey);
    if (!category) throw new Error('Unsupported receipt category');

    const clearMime = category.mimeColumn ? `, ${category.mimeColumn} = NULL` : '';
    const result = await store.db.query(`
        UPDATE ${category.table} AS r
        SET ${category.imageColumn} = NULL${clearMime}
        WHERE ${category.storedCondition}
          AND ${category.eligibleCondition}
          AND ${category.categoryCondition}
    `);
    return result.rowCount;
}

async function purgeExpiredReceipts() {
    await store.ready;
    const deleted = {};
    for (const categoryKey of Object.keys(categories)) {
        deleted[categoryKey] = await deleteEligible(categoryKey);
    }
    return deleted;
}

let scheduledTimer = null;
let purgeInProgress = false;

async function runScheduledPurge() {
    if (purgeInProgress) return;
    purgeInProgress = true;
    try {
        const deleted = await purgeExpiredReceipts();
        const removed = Object.values(deleted).reduce((total, count) => total + count, 0);
        if (removed > 0) console.info('Expired receipt images removed:', deleted);
    } catch (error) {
        console.error('Scheduled receipt retention cleanup failed:', error.message);
    } finally {
        purgeInProgress = false;
    }
}

function startScheduler() {
    if (scheduledTimer) return;
    runScheduledPurge();
    scheduledTimer = setInterval(runScheduledPurge, RETENTION_INTERVAL_MS);
    scheduledTimer.unref?.();
}

module.exports = {
    RETENTION_DAYS,
    categories,
    getCounts,
    deleteEligible,
    purgeExpiredReceipts,
    startScheduler
};
