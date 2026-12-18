const initializedDatabases = new WeakMap();

async function ensureSchema(db) {
    if (initializedDatabases.has(db)) return initializedDatabases.get(db);

    const initialization = (async () => {
        await db.query(`
        CREATE TABLE IF NOT EXISTS cashier_wallet_modes (
            cashier_id BIGINT NOT NULL,
            game_key TEXT NOT NULL,
            wallet_mode TEXT NOT NULL CHECK(wallet_mode IN ('package', 'cash')),
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (cashier_id, game_key)
        );
        CREATE TABLE IF NOT EXISTS agent_cashier_wallet_settings (
            owner_user_id BIGINT PRIMARY KEY,
            wallet_mode TEXT NOT NULL DEFAULT 'package' CHECK(wallet_mode IN ('package', 'cash')),
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS agent_cashier_game_wallet_modes (
            owner_user_id BIGINT NOT NULL,
            game_key TEXT NOT NULL,
            wallet_mode TEXT NOT NULL CHECK(wallet_mode IN ('package', 'cash')),
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (owner_user_id, game_key)
        );
        CREATE TABLE IF NOT EXISTS cashier_game_wallets (
            cashier_id BIGINT NOT NULL,
            game_key TEXT NOT NULL,
            package_balance REAL NOT NULL DEFAULT 0 CHECK(package_balance >= 0),
            target_rtp REAL NOT NULL DEFAULT 95 CHECK(target_rtp >= 1 AND target_rtp <= 100),
            max_ticket_stake REAL CHECK(max_ticket_stake IS NULL OR max_ticket_stake > 0),
            max_daily_stake REAL CHECK(max_daily_stake IS NULL OR max_daily_stake > 0),
            agent_max_ticket_stake REAL CHECK(agent_max_ticket_stake IS NULL OR agent_max_ticket_stake > 0),
            agent_max_daily_stake REAL CHECK(agent_max_daily_stake IS NULL OR agent_max_daily_stake > 0),
            updated_by TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (cashier_id, game_key)
        );
        CREATE TABLE IF NOT EXISTS cashier_game_wallet_ledger (
            id BIGSERIAL PRIMARY KEY,
            cashier_id BIGINT NOT NULL,
            game_key TEXT NOT NULL,
            entry_type TEXT NOT NULL CHECK(entry_type IN ('allocation', 'stake', 'payout', 'refund')),
            amount REAL NOT NULL,
            balance_after REAL NOT NULL,
            actor_name TEXT NOT NULL DEFAULT '',
            description TEXT NOT NULL DEFAULT '',
            created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS idx_cashier_game_wallet_ledger
            ON cashier_game_wallet_ledger(cashier_id, game_key, created_at DESC);
        `);

        const { rows } = await db.query(
            `SELECT column_name
             FROM information_schema.columns
             WHERE table_schema = 'public'
               AND table_name = 'cashier_game_wallets'`,
            []
        );
        const walletColumns = new Set(rows.map(r => r.column_name));
        const requiredColumns = [
            ['max_ticket_stake', 'REAL CHECK(max_ticket_stake IS NULL OR max_ticket_stake > 0)'],
            ['max_daily_stake', 'REAL CHECK(max_daily_stake IS NULL OR max_daily_stake > 0)'],
            ['agent_max_ticket_stake', 'REAL CHECK(agent_max_ticket_stake IS NULL OR agent_max_ticket_stake > 0)'],
            ['agent_max_daily_stake', 'REAL CHECK(agent_max_daily_stake IS NULL OR agent_max_daily_stake > 0)']
        ];
        for (const [name, definition] of requiredColumns) {
            if (!walletColumns.has(name)) {
                await db.query(`ALTER TABLE cashier_game_wallets ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
            }
        }
    })();

    initializedDatabases.set(db, initialization);
    try {
        await initialization;
    } catch (error) {
        initializedDatabases.delete(db);
        throw error;
    }
}

async function getCashierWallet(db, cashierId, gameKey) {
    await ensureSchema(db);
    const cashierResult = await db.query(
        `SELECT owner_user_id, package_mode, package_balance FROM agent_cashiers WHERE id = $1`,
        [cashierId]
    );
    const cashier = cashierResult.rows[0];
    if (!cashier) return null;
    const settingsResult = await db.query(`SELECT
            COALESCE(cashier_modes.wallet_mode, all_cashier_modes.wallet_mode,
                game_modes.wallet_mode,
                agent_settings.wallet_mode, 'package') AS wallet_mode
        FROM (SELECT $1::BIGINT AS owner_user_id) cashier
        LEFT JOIN agent_cashier_wallet_settings agent_settings
            ON agent_settings.owner_user_id = cashier.owner_user_id
        LEFT JOIN agent_cashier_game_wallet_modes game_modes
            ON game_modes.owner_user_id = cashier.owner_user_id AND game_modes.game_key = $2
        LEFT JOIN cashier_wallet_modes cashier_modes
            ON cashier_modes.cashier_id = $3 AND cashier_modes.game_key = $2
        LEFT JOIN cashier_wallet_modes all_cashier_modes
            ON all_cashier_modes.cashier_id = $3 AND all_cashier_modes.game_key = 'all'`,
        [cashier.owner_user_id, gameKey, cashierId]
    );
    const settings = settingsResult.rows[0];
    const gameWalletResult = await db.query(`SELECT package_balance, target_rtp, max_ticket_stake,
            max_daily_stake, agent_max_ticket_stake, agent_max_daily_stake
        FROM cashier_game_wallets WHERE cashier_id = $1 AND game_key = $2`,
        [cashierId, gameKey]
    );
    const gameWallet = gameWalletResult.rows[0];
    const effectiveLimit = (...values) => {
        const configured = values.map(value => value == null ? null : Number(value))
            .filter(value => Number.isFinite(value) && value > 0);
        return configured.length ? Math.min(...configured) : null;
    };
    return {
        walletMode: settings ? settings.wallet_mode : 'package',
        packageMode: cashier.package_mode || 'per_game',
        packageBalance: cashier.package_mode === 'shared'
            ? Number(cashier.package_balance) || 0
            : Number(gameWallet && gameWallet.package_balance) || 0,
        targetRtp: gameWallet ? Number(gameWallet.target_rtp) : null,
        maxTicketStake: gameWallet
            ? effectiveLimit(gameWallet.max_ticket_stake, gameWallet.agent_max_ticket_stake)
            : null,
        maxDailyStake: gameWallet
            ? effectiveLimit(gameWallet.max_daily_stake, gameWallet.agent_max_daily_stake)
            : null,
        rootMaxTicketStake: gameWallet && gameWallet.max_ticket_stake != null
            ? Number(gameWallet.max_ticket_stake)
            : null,
        rootMaxDailyStake: gameWallet && gameWallet.max_daily_stake != null
            ? Number(gameWallet.max_daily_stake)
            : null,
        agentMaxTicketStake: gameWallet && gameWallet.agent_max_ticket_stake != null
            ? Number(gameWallet.agent_max_ticket_stake)
            : null,
        agentMaxDailyStake: gameWallet && gameWallet.agent_max_daily_stake != null
            ? Number(gameWallet.agent_max_daily_stake)
            : null
    };
}

async function deductPackageStake(db, { cashierId, gameKey, amount, actorName, description }) {
    await ensureSchema(db);
    const stake = Math.round(Number(amount) * 100) / 100;
    if (!Number.isFinite(stake) || stake <= 0) {
        throw new Error('Package stake must be a positive amount.');
    }
    const cashierLock = await db.query(
        'SELECT id FROM agent_cashiers WHERE id = $1 FOR UPDATE',
        [cashierId]
    );
    if (!cashierLock.rows[0]) return { error: 'Cashier account not found.', status: 404 };
    const wallet = await getCashierWallet(db, cashierId, gameKey);
    if (!wallet) return { error: 'Cashier account not found.', status: 404 };
    if (wallet.maxTicketStake != null && stake > wallet.maxTicketStake) {
        return {
            error: `Ticket stake exceeds this cashier's ${gameKey} limit of ${wallet.maxTicketStake.toFixed(2)} ETB.`,
            status: 409,
            walletMode: wallet.walletMode,
            maxTicketStake: wallet.maxTicketStake
        };
    }
    if (wallet.maxDailyStake != null) {
        const dailyStakeResult = await db.query(`SELECT COALESCE(SUM(amount), 0) AS total
            FROM cashier_game_wallet_ledger
            WHERE cashier_id = $1 AND game_key = $2 AND entry_type = 'stake'
              AND CAST(created_at AS DATE) = CURRENT_DATE`,
            [cashierId, gameKey]
        );
        const dailyStake = Number(dailyStakeResult.rows[0].total) || 0;
        if (dailyStake + stake > wallet.maxDailyStake) {
            return {
                error: `This cashier's ${gameKey} daily stake risk cap is ${wallet.maxDailyStake.toFixed(2)} ETB.`,
                status: 409,
                walletMode: wallet.walletMode,
                maxDailyStake: wallet.maxDailyStake
            };
        }
    }
    if (wallet.walletMode === 'cash') {
        await db.query(`INSERT INTO cashier_game_wallet_ledger
            (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
            VALUES ($1, $2, 'stake', $3, $4, $5, $6)`,
            [cashierId, gameKey, stake, wallet.packageBalance, actorName || '',
                description || `${gameKey} cash stake`]
        );
        return { walletMode: 'cash', packageBalance: null };
    }
    if (wallet.packageBalance < stake) {
        return {
            error: wallet.packageMode === 'shared'
                ? 'Insufficient grand package balance. Add funds before printing this ticket.'
                : `Insufficient ${gameKey} package balance. Add funds before printing this ticket.`,
            status: 409,
            walletMode: 'package',
            packageMode: wallet.packageMode,
            packageBalance: wallet.packageBalance
        };
    }
    const updated = wallet.packageMode === 'shared'
        ? await db.query(`UPDATE agent_cashiers
            SET package_balance = package_balance - $1, updated_at = CURRENT_TIMESTAMP
            WHERE id = $2 AND package_mode = 'shared' AND package_balance >= $1
            RETURNING package_balance`,
            [stake, cashierId])
        : await db.query(`UPDATE cashier_game_wallets
            SET package_balance = package_balance - $1, updated_at = CURRENT_TIMESTAMP
            WHERE cashier_id = $2 AND game_key = $3 AND package_balance >= $1
            RETURNING package_balance`,
            [stake, cashierId, gameKey]);
    if (!updated.rowCount) {
        const currentBalance = wallet.packageMode === 'shared'
            ? Number((await db.query('SELECT package_balance FROM agent_cashiers WHERE id = $1', [cashierId])).rows[0]?.package_balance) || 0
            : Number((await db.query(`SELECT package_balance FROM cashier_game_wallets
                WHERE cashier_id = $1 AND game_key = $2`, [cashierId, gameKey])).rows[0]?.package_balance) || 0;
        return {
            error: wallet.packageMode === 'shared'
                ? 'Insufficient grand package balance. Add funds before printing this ticket.'
                : `Insufficient ${gameKey} package balance. Add funds before printing this ticket.`,
            status: 409,
            walletMode: 'package',
            packageBalance: currentBalance
        };
    }
    const balanceAfter = Math.round(Number(updated.rows[0].package_balance) * 100) / 100;
    await db.query(`INSERT INTO cashier_game_wallet_ledger
        (cashier_id, game_key, entry_type, amount, balance_after, actor_name, description)
        VALUES ($1, $2, 'stake', $3, $4, $5, $6)`,
        [cashierId, gameKey, stake, balanceAfter, actorName || '',
            description || `${gameKey} ${wallet.packageMode === 'shared' ? 'grand package' : 'ticket'} stake`]
    );
    return { walletMode: 'package', packageMode: wallet.packageMode, packageBalance: balanceAfter };
}

module.exports = { ensureSchema, getCashierWallet, deductPackageStake };
