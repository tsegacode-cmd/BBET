-- Sport Prediction Database Tables (PostgreSQL)
-- Run this to create the necessary tables for sport prediction system

-- 1. Matches table - stores all scheduled matches
CREATE TABLE IF NOT EXISTS sport_matches (
    id SERIAL PRIMARY KEY,
    external_id TEXT UNIQUE, -- External API match ID if applicable
    sport TEXT NOT NULL, -- football, basketball, tennis, etc.
    league_code TEXT NOT NULL, -- EPL, LLG, ISA, UCL, etc.
    league_name TEXT NOT NULL,
    home_team_code TEXT NOT NULL, -- ARS, LIV, MCI, etc.
    home_team_name TEXT NOT NULL,
    away_team_code TEXT NOT NULL,
    away_team_name TEXT NOT NULL,
    home_team_rating INTEGER DEFAULT 70,
    away_team_rating INTEGER DEFAULT 70,
    kickoff TIMESTAMPTZ NOT NULL, -- Match start time
    status TEXT DEFAULT 'scheduled', -- scheduled, live, ended, cancelled, settled
    phase TEXT DEFAULT 'pre', -- pre, live, ended
    home_score INTEGER DEFAULT 0,
    away_score INTEGER DEFAULT 0,
    winner TEXT, -- home, away, draw
    settled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    is_published BOOLEAN DEFAULT FALSE,
    published_at TIMESTAMPTZ,
    metadata TEXT -- JSON for additional data
);

-- 2. Odds table - stores odds for each market per match
CREATE TABLE IF NOT EXISTS sport_odds (
    id SERIAL PRIMARY KEY,
    match_id INTEGER NOT NULL,
    market_key TEXT NOT NULL, -- winner, chance, goals, combo, cards, corners, handball, btts, score
    pick_key TEXT NOT NULL, -- 1, X, 2, 1X, 12, X2, O2.5, U2.5, etc.
    pick_label TEXT NOT NULL, -- Display label
    odds_value REAL NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE,
    UNIQUE(match_id, market_key, pick_key)
);

-- 3. Bets table - stores user bets
CREATE TABLE IF NOT EXISTS sport_bets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    match_id INTEGER NOT NULL,
    market_key TEXT NOT NULL,
    pick_key TEXT NOT NULL,
    pick_label TEXT NOT NULL,
    odds_value REAL NOT NULL,
    stake REAL NOT NULL,
    potential_win REAL NOT NULL, -- stake * odds (accumulator total)
    slip_id TEXT, -- For accumulator bets
    status TEXT DEFAULT 'open', -- open, won, lost, void, cancelled
    result TEXT, -- win, lose, void
    settled_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (match_id) REFERENCES sport_matches(id),
    FOREIGN KEY (user_id) REFERENCES users(id)
);

-- 4. Match results table - stores final results for settlement
CREATE TABLE IF NOT EXISTS sport_results (
    id SERIAL PRIMARY KEY,
    match_id INTEGER NOT NULL UNIQUE,
    home_score INTEGER NOT NULL,
    away_score INTEGER NOT NULL,
    winner TEXT NOT NULL, -- home, away, draw
    half_time_home_score INTEGER DEFAULT 0,
    half_time_away_score INTEGER DEFAULT 0,
    corners_home INTEGER DEFAULT 0,
    corners_away INTEGER DEFAULT 0,
    cards_yellow_home INTEGER DEFAULT 0,
    cards_yellow_away INTEGER DEFAULT 0,
    cards_red_home INTEGER DEFAULT 0,
    cards_red_away INTEGER DEFAULT 0,
    handballs_home INTEGER DEFAULT 0,
    handballs_away INTEGER DEFAULT 0,
    stats_json TEXT, -- Full match statistics JSON
    settled_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    settled_by TEXT, -- admin, auto, api
    FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
);

-- 5. Live match events - for socket updates
CREATE TABLE IF NOT EXISTS sport_live_events (
    id SERIAL PRIMARY KEY,
    match_id INTEGER NOT NULL,
    event_type TEXT NOT NULL, -- goal, card, corner, substitution, penalty, var, kickoff, halftime, fulltime
    minute INTEGER NOT NULL,
    team TEXT, -- home, away
    player_name TEXT,
    description TEXT,
    home_score INTEGER,
    away_score INTEGER,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
);

-- 6. Sport settings - RTP, margins, limits per sport/league
CREATE TABLE IF NOT EXISTS sport_settings (
    id SERIAL PRIMARY KEY,
    scope_type TEXT NOT NULL, -- global, sport, league
    scope_value TEXT NOT NULL, -- 'global', 'football', 'EPL', etc.
    rtp_target REAL DEFAULT 95.0,
    profit_margin REAL DEFAULT 5.0,
    min_bet REAL DEFAULT 1.0,
    max_bet REAL DEFAULT 10000.0,
    auto_adjust_enabled BOOLEAN DEFAULT FALSE,
    auto_target_rtp REAL DEFAULT 95.0,
    auto_step REAL DEFAULT 1.0,
    commission REAL DEFAULT 0.0,
    is_enabled BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(scope_type, scope_value)
);

-- 7. Indexes for performance
CREATE INDEX IF NOT EXISTS idx_sport_matches_status ON sport_matches(status);
CREATE INDEX IF NOT EXISTS idx_sport_matches_kickoff ON sport_matches(kickoff);
CREATE INDEX IF NOT EXISTS idx_sport_matches_league ON sport_matches(league_code);
CREATE INDEX IF NOT EXISTS idx_sport_matches_published ON sport_matches(is_published);
CREATE INDEX IF NOT EXISTS idx_sport_odds_match ON sport_odds(match_id);
CREATE INDEX IF NOT EXISTS idx_sport_bets_user ON sport_bets(user_id);
CREATE INDEX IF NOT EXISTS idx_sport_bets_match ON sport_bets(match_id);
CREATE INDEX IF NOT EXISTS idx_sport_bets_status ON sport_bets(status);
CREATE INDEX IF NOT EXISTS idx_sport_bets_slip ON sport_bets(slip_id);
CREATE INDEX IF NOT EXISTS idx_sport_live_events_match ON sport_live_events(match_id);

-- 8. Trigger to update updated_at timestamps
CREATE OR REPLACE FUNCTION update_sport_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_sport_matches_timestamp ON sport_matches;
CREATE TRIGGER update_sport_matches_timestamp
BEFORE UPDATE ON sport_matches
FOR EACH ROW EXECUTE FUNCTION update_sport_updated_at();

DROP TRIGGER IF EXISTS update_sport_odds_timestamp ON sport_odds;
CREATE TRIGGER update_sport_odds_timestamp
BEFORE UPDATE ON sport_odds
FOR EACH ROW EXECUTE FUNCTION update_sport_updated_at();

DROP TRIGGER IF EXISTS update_sport_settings_timestamp ON sport_settings;
CREATE TRIGGER update_sport_settings_timestamp
BEFORE UPDATE ON sport_settings
FOR EACH ROW EXECUTE FUNCTION update_sport_updated_at();

-- 9. Default sport settings
INSERT INTO sport_settings (scope_type, scope_value, rtp_target, profit_margin, min_bet, max_bet, auto_adjust_enabled, auto_target_rtp, auto_step, commission, is_enabled) VALUES
('global', 'global', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'football', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'basketball', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'tennis', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'handball', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'ice-hockey', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'volleyball', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'american-football', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'baseball', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'rugby', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE),
('sport', 'cricket', 95.0, 5.0, 1.0, 10000.0, FALSE, 95.0, 1.0, 0.0, TRUE);