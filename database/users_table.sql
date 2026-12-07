CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    fullname VARCHAR(255) NOT NULL,
    username VARCHAR(100) NOT NULL UNIQUE,
    phone VARCHAR(20) NOT NULL,
    email VARCHAR(255) DEFAULT '',
    password VARCHAR(255) NOT NULL,
    balance NUMERIC(10, 2) DEFAULT 0.00,
    bonus_balance NUMERIC(10, 2) NOT NULL DEFAULT 0.00,
    coins NUMERIC(18, 2) NOT NULL DEFAULT 0,
    tickets NUMERIC(18, 2) NOT NULL DEFAULT 0,
    spins NUMERIC(18, 2) NOT NULL DEFAULT 0,
    city VARCHAR(100) DEFAULT '',
    address TEXT DEFAULT '',
    bank_account VARCHAR(100) DEFAULT '',
    wallet_account VARCHAR(100) DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'banned'))
);

CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_phone ON users(phone);
CREATE INDEX IF NOT EXISTS idx_users_created_at ON users(created_at);

CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL CHECK (type IN ('deposit', 'withdraw', 'win', 'bet')),
    amount NUMERIC(10, 2) NOT NULL,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'failed', 'cancelled')),
    payment_method VARCHAR(50) DEFAULT '',
    reference_number VARCHAR(100) DEFAULT '',
    description TEXT DEFAULT '',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_type ON transactions(type);
CREATE INDEX IF NOT EXISTS idx_transactions_status ON transactions(status);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at);

CREATE TABLE IF NOT EXISTS game_history (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    game_type TEXT NOT NULL CHECK (game_type IN ('bingo', 'speed_bingo', 'kesh_kesh', 'lucky', 'casino')),
    room_id VARCHAR(100) DEFAULT '',
    stake NUMERIC(10, 2) NOT NULL,
    win_amount NUMERIC(10, 2) DEFAULT 0.00,
    result TEXT DEFAULT 'pending' CHECK (result IN ('win', 'lose', 'pending')),
    game_data JSONB,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_game_history_user_id ON game_history(user_id);
CREATE INDEX IF NOT EXISTS idx_game_history_game_type ON game_history(game_type);
CREATE INDEX IF NOT EXISTS idx_game_history_created_at ON game_history(created_at);
