-- Platform Database Schema
-- PostgreSQL Database

-- Users Table
CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    full_name VARCHAR(100),
    phone VARCHAR(20),
    balance DECIMAL(10, 2) DEFAULT 0.00,
    bonus_balance DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    coins REAL NOT NULL DEFAULT 0,
    tickets REAL NOT NULL DEFAULT 0,
    spins REAL NOT NULL DEFAULT 0,
    status VARCHAR(20) DEFAULT 'active',
    role VARCHAR(20) DEFAULT 'user',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMPTZ
);

-- Admin Users Table
CREATE TABLE IF NOT EXISTS admin_users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    email VARCHAR(100) UNIQUE NOT NULL,
    role VARCHAR(20) DEFAULT 'admin',
    permissions TEXT,
    status VARCHAR(20) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    last_login TIMESTAMPTZ
);

-- Transactions Table
CREATE TABLE IF NOT EXISTS transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    transaction_type VARCHAR(20) NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    balance_before DECIMAL(10, 2),
    balance_after DECIMAL(10, 2),
    description TEXT,
    status VARCHAR(20) DEFAULT 'completed',
    reference_id VARCHAR(100),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS wallet_exchange_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    coins_per_etb REAL NOT NULL DEFAULT 1000,
    fee_percent REAL NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO wallet_exchange_settings (id, coins_per_etb, fee_percent)
VALUES (1, 1000, 0) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS bingo_bonus_layout_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    page_max_width INTEGER NOT NULL DEFAULT 1440,
    card_min_width INTEGER NOT NULL DEFAULT 165,
    card_min_height INTEGER NOT NULL DEFAULT 224,
    tv_width INTEGER NOT NULL DEFAULT 280,
    tv_height INTEGER NOT NULL DEFAULT 245,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO bingo_bonus_layout_settings
    (id, page_max_width, card_min_width, card_min_height, tv_width, tv_height)
VALUES (1, 1440, 165, 224, 280, 245) ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS wallet_exchange_ledger (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    request_key TEXT NOT NULL UNIQUE,
    direction TEXT NOT NULL,
    source_amount REAL NOT NULL,
    gross_etb REAL NOT NULL,
    fee_etb REAL NOT NULL,
    credited_amount REAL NOT NULL,
    coins_per_etb REAL NOT NULL,
    fee_percent REAL NOT NULL,
    source_before REAL NOT NULL,
    source_after REAL NOT NULL,
    destination_before REAL NOT NULL,
    destination_after REAL NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Bingo Rooms Table
CREATE TABLE IF NOT EXISTS bingo_rooms (
    id SERIAL PRIMARY KEY,
    room_number INTEGER UNIQUE NOT NULL,
    name VARCHAR(50) NOT NULL,
    stake DECIMAL(10, 2) NOT NULL,
    prize_pool DECIMAL(10, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'waiting',
    max_players INTEGER DEFAULT 100,
    current_players INTEGER DEFAULT 0,
    round_number INTEGER DEFAULT 1,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Kesh Kesh Rooms Table
CREATE TABLE IF NOT EXISTS keshkesh_rooms (
    id SERIAL PRIMARY KEY,
    room_number INTEGER UNIQUE NOT NULL,
    name VARCHAR(50) NOT NULL,
    stake DECIMAL(10, 2) NOT NULL,
    prize_pool DECIMAL(10, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'waiting',
    max_players INTEGER DEFAULT 100,
    current_players INTEGER DEFAULT 0,
    round_number INTEGER DEFAULT 1,
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Game Sessions Table
CREATE TABLE IF NOT EXISTS game_sessions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    game_type VARCHAR(20) NOT NULL,
    room_id INTEGER NOT NULL,
    card_numbers TEXT,
    stake_amount DECIMAL(10, 2) NOT NULL,
    win_amount DECIMAL(10, 2) DEFAULT 0.00,
    status VARCHAR(20) DEFAULT 'active',
    started_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    ended_at TIMESTAMPTZ,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Winners Table
CREATE TABLE IF NOT EXISTS winners (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    game_type VARCHAR(20) NOT NULL,
    room_id INTEGER NOT NULL,
    prize_amount DECIMAL(10, 2) NOT NULL,
    card_numbers TEXT,
    win_type VARCHAR(50),
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Lucky Draws Table
CREATE TABLE IF NOT EXISTS lucky_draws (
    id SERIAL PRIMARY KEY,
    draw_code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    prize_pool DECIMAL(10, 2) NOT NULL,
    entry_fee DECIMAL(10, 2) DEFAULT 0.00,
    max_participants INTEGER,
    current_participants INTEGER DEFAULT 0,
    draw_date TIMESTAMPTZ NOT NULL,
    status VARCHAR(20) DEFAULT 'scheduled',
    winner_id INTEGER,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    drawn_at TIMESTAMPTZ,
    FOREIGN KEY (winner_id) REFERENCES users(id)
);

-- Lucky Draw Entries Table
CREATE TABLE IF NOT EXISTS lucky_draw_entries (
    id SERIAL PRIMARY KEY,
    draw_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    entry_number VARCHAR(50) NOT NULL,
    status VARCHAR(20) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (draw_id) REFERENCES lucky_draws(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Leaderboard Table
CREATE TABLE IF NOT EXISTS leaderboard (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    game_type VARCHAR(20) NOT NULL,
    total_wins INTEGER DEFAULT 0,
    total_winnings DECIMAL(10, 2) DEFAULT 0.00,
    total_games INTEGER DEFAULT 0,
    win_rate DECIMAL(5, 2) DEFAULT 0.00,
    rank_position INTEGER,
    period VARCHAR(20) DEFAULT 'all_time',
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Marketing Campaigns Table
CREATE TABLE IF NOT EXISTS marketing_campaigns (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    campaign_type VARCHAR(50),
    bonus_amount DECIMAL(10, 2),
    bonus_percentage DECIMAL(5, 2),
    start_date TIMESTAMPTZ,
    end_date TIMESTAMPTZ,
    status VARCHAR(20) DEFAULT 'active',
    target_users TEXT,
    conversion_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Promotions Table
CREATE TABLE IF NOT EXISTS promotions (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
    message_link_text VARCHAR(100),
    message_link_url TEXT,
    type VARCHAR(20) NOT NULL,
    campaign_category VARCHAR(20) NOT NULL DEFAULT 'announcement',
    popup_style TEXT NOT NULL DEFAULT 'fullscreen',
    popup_on_login BOOLEAN NOT NULL DEFAULT TRUE,
    popup_on_homepage BOOLEAN NOT NULL DEFAULT TRUE,
    popup_auto_slide BOOLEAN NOT NULL DEFAULT TRUE,
    popup_slide_interval INTEGER NOT NULL DEFAULT 12,
    image TEXT,
    sound TEXT,
    status VARCHAR(20) DEFAULT 'active',
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    views INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS winner_notification_campaigns (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    page_scope TEXT NOT NULL DEFAULT 'all',
    min_amount INTEGER NOT NULL DEFAULT 1,
    max_amount INTEGER NOT NULL DEFAULT 3000,
    status TEXT NOT NULL DEFAULT 'inactive',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Hero Slides Table
CREATE TABLE IF NOT EXISTS hero_slides (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT NOT NULL,
    button_text VARCHAR(100),
    button_link VARCHAR(200),
    image TEXT,
    video TEXT,
    image_scale INTEGER NOT NULL DEFAULT 100,
    image_position_x INTEGER NOT NULL DEFAULT 50,
    image_position_y INTEGER NOT NULL DEFAULT 50,
    image_brightness INTEGER NOT NULL DEFAULT 105,
    image_contrast INTEGER NOT NULL DEFAULT 110,
    image_saturation INTEGER NOT NULL DEFAULT 110,
    status VARCHAR(20) DEFAULT 'active',
    slide_order INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Leaderboard Settings Table
CREATE TABLE IF NOT EXISTS leaderboard_settings (
    id SERIAL PRIMARY KEY,
    min_rounds_qualify INTEGER DEFAULT 10,
    min_win_rate INTEGER DEFAULT 50,
    max_players_shown INTEGER DEFAULT 10,
    reset_period VARCHAR(20) DEFAULT 'daily',
    ranking_method VARCHAR(20) DEFAULT 'wins',
    show_inactive_players VARCHAR(10) DEFAULT 'no',
    leaderboard_enabled BOOLEAN DEFAULT TRUE,
    last_updated TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Leaderboard Players Table
CREATE TABLE IF NOT EXISTS leaderboard_players (
    id SERIAL PRIMARY KEY,
    username VARCHAR(100) NOT NULL,
    stake_amount INTEGER NOT NULL,
    wins INTEGER DEFAULT 0,
    games INTEGER DEFAULT 0,
    win_rate DECIMAL(5,2) DEFAULT 0,
    prize_amount DECIMAL(10,2) DEFAULT 0,
    rank_position INTEGER,
    status VARCHAR(20) DEFAULT 'active',
    last_played TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- System Settings Table
CREATE TABLE IF NOT EXISTS system_settings (
    id SERIAL PRIMARY KEY,
    setting_key VARCHAR(100) UNIQUE NOT NULL,
    setting_value TEXT,
    setting_type VARCHAR(50),
    description TEXT,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Activity Logs Table
CREATE TABLE IF NOT EXISTS activity_logs (
    id SERIAL PRIMARY KEY,
    user_id INTEGER,
    admin_id INTEGER,
    action VARCHAR(100) NOT NULL,
    description TEXT,
    ip_address VARCHAR(50),
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (admin_id) REFERENCES admin_users(id)
);

-- Deposits Table
CREATE TABLE IF NOT EXISTS deposits (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    payment_method VARCHAR(50),
    transaction_id VARCHAR(100),
    status VARCHAR(20) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMPTZ,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Withdrawals Table
CREATE TABLE IF NOT EXISTS withdrawals (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    amount DECIMAL(10, 2) NOT NULL,
    payment_method VARCHAR(50),
    account_details TEXT,
    status VARCHAR(20) DEFAULT 'pending',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    processed_at TIMESTAMPTZ,
    processed_by INTEGER,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (processed_by) REFERENCES admin_users(id)
);

-- Create Indexes for Performance
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_status ON users(status);
CREATE INDEX IF NOT EXISTS idx_transactions_user_id ON transactions(user_id);
CREATE INDEX IF NOT EXISTS idx_transactions_created_at ON transactions(created_at);
CREATE INDEX IF NOT EXISTS idx_game_sessions_user_id ON game_sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_game_sessions_status ON game_sessions(status);
CREATE INDEX IF NOT EXISTS idx_winners_user_id ON winners(user_id);
CREATE INDEX IF NOT EXISTS idx_winners_created_at ON winners(created_at);
CREATE INDEX IF NOT EXISTS idx_lucky_draws_status ON lucky_draws(status);
CREATE INDEX IF NOT EXISTS idx_lucky_draw_entries_draw_id ON lucky_draw_entries(draw_id);
CREATE INDEX IF NOT EXISTS idx_leaderboard_user_id ON leaderboard(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_user_id ON activity_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_activity_logs_created_at ON activity_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_promotions_status ON promotions(status);
CREATE INDEX IF NOT EXISTS idx_promotions_dates ON promotions(start_date, end_date);

-- Free Gifts Table
CREATE TABLE IF NOT EXISTS free_gifts (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    icon TEXT,
    reward_type VARCHAR(50) NOT NULL DEFAULT 'balance',
    reward_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    status VARCHAR(20) DEFAULT 'available',
    expires_at DATE NOT NULL,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS free_gift_claims (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    gift_id INTEGER NOT NULL,
    claimed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (gift_id) REFERENCES free_gifts(id)
);

-- Daily Gifts Table
CREATE TABLE IF NOT EXISTS daily_gifts (
    id SERIAL PRIMARY KEY,
    day_number INTEGER NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    icon TEXT,
    reward_type VARCHAR(50) NOT NULL DEFAULT 'balance',
    reward_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    status VARCHAR(20) DEFAULT 'active',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS daily_gift_claims (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    day_number INTEGER NOT NULL,
    reward_type VARCHAR(50),
    reward_amount DECIMAL(10, 2),
    claimed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- Bingo Bonuses Table
CREATE TABLE IF NOT EXISTS bingo_bonuses (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    icon TEXT,
    game_type VARCHAR(50) NOT NULL DEFAULT 'bingo',
    reward_type VARCHAR(50) NOT NULL DEFAULT 'coins',
    reward_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    min_stake VARCHAR(50),
    status VARCHAR(20) DEFAULT 'available',
    expires_at DATE NOT NULL,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bingo_bonus_wallet_ledger (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    bonus_id INTEGER NOT NULL,
    reward_type TEXT NOT NULL,
    amount REAL NOT NULL,
    wallet_before REAL NOT NULL,
    wallet_after REAL NOT NULL,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (bonus_id) REFERENCES bingo_bonuses(id)
);

CREATE TABLE IF NOT EXISTS bingo_bonus_claims (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    bonus_id INTEGER NOT NULL,
    claimed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (bonus_id) REFERENCES bingo_bonuses(id)
);

-- Promo Codes Table
CREATE TABLE IF NOT EXISTS promo_codes (
    id SERIAL PRIMARY KEY,
    code VARCHAR(50) UNIQUE NOT NULL,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    icon TEXT,
    reward_type VARCHAR(50) NOT NULL DEFAULT 'balance',
    reward_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    min_bet VARCHAR(50) DEFAULT 'Any',
    status VARCHAR(20) DEFAULT 'active',
    expires_at DATE NOT NULL,
    claimed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS promo_code_claims (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    promo_id INTEGER NOT NULL,
    code VARCHAR(50),
    claimed_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    FOREIGN KEY (promo_id) REFERENCES promo_codes(id)
);

CREATE TABLE IF NOT EXISTS free_spin_settings (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    settings_json TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS free_spin_balances (
    user_id INTEGER PRIMARY KEY,
    available BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS free_spin_progress (
    user_id INTEGER NOT NULL,
    trigger_key TEXT NOT NULL,
    last_total REAL NOT NULL DEFAULT 0,
    remainder REAL NOT NULL DEFAULT 0,
    config_signature TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, trigger_key)
);

CREATE TABLE IF NOT EXISTS free_spin_ledger (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    kind TEXT NOT NULL,
    trigger_key TEXT,
    request_key TEXT,
    segment_label TEXT,
    reward_type TEXT NOT NULL,
    amount REAL NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS free_spin_requests (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    request_key TEXT NOT NULL,
    result_json TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, request_key)
);

-- Tournaments Table
CREATE TABLE IF NOT EXISTS tournaments (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    description TEXT,
    game_type VARCHAR(50) NOT NULL,
    reward_amount DECIMAL(10, 2) NOT NULL DEFAULT 0,
    reward_type VARCHAR(50) DEFAULT 'ETB',
    min_players INTEGER DEFAULT 10,
    max_players INTEGER DEFAULT 100,
    current_players INTEGER DEFAULT 0,
    status VARCHAR(20) DEFAULT 'upcoming',
    start_time TIMESTAMPTZ,
    end_time TIMESTAMPTZ,
    is_live BOOLEAN DEFAULT FALSE,
    created_by INTEGER,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES admin_users(id)
);

CREATE TABLE IF NOT EXISTS tournament_entries (
    id SERIAL PRIMARY KEY,
    tournament_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    score REAL DEFAULT 0,
    rank_position INTEGER,
    joined_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (tournament_id) REFERENCES tournaments(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS tournament_leaderboard (
    id SERIAL PRIMARY KEY,
    tournament_id INTEGER NOT NULL,
    user_id INTEGER NOT NULL,
    username VARCHAR(50),
    score REAL DEFAULT 0,
    rank_position INTEGER,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (tournament_id) REFERENCES tournaments(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS quiz_questions (
    id BIGSERIAL PRIMARY KEY,
    question_hash TEXT NOT NULL UNIQUE,
    source TEXT NOT NULL DEFAULT 'admin',
    category TEXT NOT NULL,
    locale TEXT NOT NULL,
    question_type TEXT NOT NULL,
    difficulty TEXT NOT NULL,
    prompt TEXT NOT NULL,
    choices_json TEXT NOT NULL DEFAULT '[]',
    answer TEXT NOT NULL,
    accepted_json TEXT NOT NULL DEFAULT '[]',
    explanation TEXT NOT NULL DEFAULT '',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_quiz_questions_active_category_difficulty
    ON quiz_questions (is_active, category, difficulty);

CREATE INDEX IF NOT EXISTS idx_free_gifts_status ON free_gifts(status);
CREATE INDEX IF NOT EXISTS idx_free_gift_claims_user ON free_gift_claims(user_id);
CREATE INDEX IF NOT EXISTS idx_daily_gift_claims_user ON daily_gift_claims(user_id);
CREATE INDEX IF NOT EXISTS idx_bingo_bonuses_status ON bingo_bonuses(status);
CREATE INDEX IF NOT EXISTS idx_bingo_bonuses_game ON bingo_bonuses(game_type);
CREATE INDEX IF NOT EXISTS idx_bingo_bonus_claims_user ON bingo_bonus_claims(user_id);
CREATE INDEX IF NOT EXISTS idx_promo_codes_code ON promo_codes(code);
CREATE INDEX IF NOT EXISTS idx_promo_codes_status ON promo_codes(status);
CREATE INDEX IF NOT EXISTS idx_promo_claims_user ON promo_code_claims(user_id);
CREATE INDEX IF NOT EXISTS idx_tournaments_status ON tournaments(status);
CREATE INDEX IF NOT EXISTS idx_tournaments_type ON tournaments(game_type);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_user ON tournament_entries(user_id);
CREATE INDEX IF NOT EXISTS idx_tournament_entries_tournament ON tournament_entries(tournament_id);

-- Game RTP Settings Table
CREATE TABLE IF NOT EXISTS game_rtp_settings (
    id SERIAL PRIMARY KEY,
    game_name VARCHAR(50) UNIQUE NOT NULL,
    rtp DECIMAL(5, 2) NOT NULL DEFAULT 95.00,
    profit_margin DECIMAL(5, 2) NOT NULL DEFAULT 5.00,
    win_adjustment VARCHAR(20) DEFAULT 'medium',
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Clubs/Teams Table
CREATE TABLE IF NOT EXISTS sport_clubs (
    id SERIAL PRIMARY KEY,
    sport TEXT NOT NULL,
    league_code TEXT,
    league_name TEXT,
    club_code TEXT NOT NULL,
    club_name TEXT NOT NULL,
    country TEXT,
    logo_url TEXT,
    primary_color VARCHAR(7),
    secondary_color VARCHAR(7),
    kit_type VARCHAR(20) DEFAULT 'solid',
    rating REAL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(sport, club_code)
);

-- Create Indexes for Clubs
CREATE INDEX IF NOT EXISTS idx_sport_clubs_sport ON sport_clubs(sport);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_league ON sport_clubs(league_code);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_name ON sport_clubs(club_name);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_active ON sport_clubs(is_active);

-- Insert default RTP settings for all games
INSERT INTO game_rtp_settings (game_name, rtp, profit_margin, win_adjustment) VALUES 
('keno', 95.00, 5.00, 'medium'),
('bingo', 77.00, 23.00, 'medium'),
('speed-bingo', 77.00, 23.00, 'medium'),
('spin-win', 77.00, 23.00, 'medium'),
('spinwin-virtual', 95.00, 5.00, 'medium'),
('virtual-football', 95.00, 5.00, 'medium'),
('level-bingo', 95.00, 5.00, 'medium'),
('sport-prediction', 95.00, 5.00, 'medium'),
('lucky', 95.00, 5.00, 'medium'),
('boom-mines', 95.00, 5.00, 'medium');
