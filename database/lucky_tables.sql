CREATE TABLE IF NOT EXISTS lucky_equipment (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    category VARCHAR(50) NOT NULL,
    image TEXT,
    value NUMERIC(10,2) NOT NULL,
    entry_fee NUMERIC(10,2) NOT NULL,
    max_target INTEGER NOT NULL,
    current_participants INTEGER DEFAULT 0,
    win_rate INTEGER DEFAULT 1,
    description TEXT,
    visible BOOLEAN DEFAULT TRUE,
    enabled BOOLEAN DEFAULT TRUE,
    scheduled_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS lucky_prizes (
    id SERIAL PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    type VARCHAR(50) NOT NULL,
    image TEXT,
    value NUMERIC(10,2) NOT NULL,
    entry_fee NUMERIC(10,2) NOT NULL,
    max_target INTEGER NOT NULL,
    current_participants INTEGER DEFAULT 0,
    win_rate INTEGER DEFAULT 1,
    description TEXT,
    visible BOOLEAN DEFAULT TRUE,
    enabled BOOLEAN DEFAULT TRUE,
    scheduled_date TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS lucky_participants (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    item_type TEXT NOT NULL CHECK (item_type IN ('equipment','prize')),
    item_id INTEGER NOT NULL,
    ticket_number VARCHAR(50) NOT NULL,
    entry_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    status TEXT DEFAULT 'pending' CHECK (status IN ('pending','won','lost')),
    UNIQUE (item_type, item_id, ticket_number)
);

CREATE TABLE IF NOT EXISTS lucky_winners (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    item_type TEXT NOT NULL CHECK (item_type IN ('equipment','prize')),
    item_id INTEGER NOT NULL,
    ticket_number VARCHAR(50) NOT NULL,
    prize_value NUMERIC(10,2) NOT NULL,
    win_date TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    claimed BOOLEAN DEFAULT FALSE
);
