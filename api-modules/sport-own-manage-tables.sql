-- Sport Own Manage Database Tables
-- Run /api/sport-own-manage/init-tables or execute this SQL

-- Leagues Table
CREATE TABLE IF NOT EXISTS sport_leagues (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    short_name TEXT,
    sport TEXT NOT NULL DEFAULT 'football',
    league_type TEXT NOT NULL DEFAULT 'league',
    country TEXT NOT NULL,
    country_code TEXT,
    continent TEXT,
    tier INTEGER DEFAULT 1,
    season TEXT,
    logo_url TEXT,
    is_active INTEGER DEFAULT 1,
    is_published INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Tournaments Table
CREATE TABLE IF NOT EXISTS sport_tournaments (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    short_name TEXT,
    sport TEXT NOT NULL DEFAULT 'football',
    league_type TEXT NOT NULL DEFAULT 'cup',
    country TEXT,
    country_code TEXT,
    continent TEXT,
    season TEXT,
    logo_url TEXT,
    is_active INTEGER DEFAULT 1,
    is_published INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Clubs Table
CREATE TABLE IF NOT EXISTS sport_clubs (
    id TEXT PRIMARY KEY,
    code TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    short_name TEXT,
    sport TEXT NOT NULL DEFAULT 'football',
    country TEXT NOT NULL,
    country_code TEXT,
    league_code TEXT,
    city TEXT,
    founded INTEGER,
    stadium TEXT,
    stadium_capacity INTEGER,
    logo_url TEXT,
    primary_color TEXT DEFAULT '#334155',
    secondary_color TEXT DEFAULT '#94a3b8',
    kit_type TEXT DEFAULT 'solid',
    rating REAL,
    is_active INTEGER DEFAULT 1,
    is_national_team INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (league_code) REFERENCES sport_leagues(code) ON DELETE SET NULL
);

-- Matches Table
CREATE TABLE IF NOT EXISTS sport_matches (
    id TEXT PRIMARY KEY,
    external_id TEXT,
    sport TEXT NOT NULL,
    league_code TEXT NOT NULL,
    league_name TEXT NOT NULL,
    home_team_code TEXT NOT NULL,
    home_team_name TEXT NOT NULL,
    away_team_code TEXT NOT NULL,
    away_team_name TEXT NOT NULL,
    kickoff TIMESTAMPTZ,
    status TEXT DEFAULT 'scheduled',
    phase TEXT DEFAULT 'pre',
    home_score INTEGER DEFAULT 0,
    away_score INTEGER DEFAULT 0,
    is_published INTEGER DEFAULT 0,
    published_at TIMESTAMPTZ,
    metadata TEXT,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP
);

-- Odds Table
CREATE TABLE IF NOT EXISTS sport_odds (
    id TEXT PRIMARY KEY,
    match_id TEXT NOT NULL,
    market_key TEXT NOT NULL,
    pick_key TEXT NOT NULL,
    pick_label TEXT NOT NULL,
    odds_value REAL NOT NULL,
    is_active INTEGER DEFAULT 1,
    created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (match_id) REFERENCES sport_matches(id) ON DELETE CASCADE
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_sport_leagues_code ON sport_leagues(code);
CREATE INDEX IF NOT EXISTS idx_sport_leagues_sport ON sport_leagues(sport);
CREATE INDEX IF NOT EXISTS idx_sport_leagues_country ON sport_leagues(country);
CREATE INDEX IF NOT EXISTS idx_sport_leagues_continent ON sport_leagues(continent);
CREATE INDEX IF NOT EXISTS idx_sport_leagues_tier ON sport_leagues(tier);
CREATE INDEX IF NOT EXISTS idx_sport_leagues_active ON sport_leagues(is_active);
CREATE INDEX IF NOT EXISTS idx_sport_tournaments_code ON sport_tournaments(code);
CREATE INDEX IF NOT EXISTS idx_sport_tournaments_sport ON sport_tournaments(sport);
CREATE INDEX IF NOT EXISTS idx_sport_tournaments_country ON sport_tournaments(country);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_code ON sport_clubs(code);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_name ON sport_clubs(name);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_country ON sport_clubs(country);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_league ON sport_clubs(league_code);
CREATE INDEX IF NOT EXISTS idx_sport_clubs_active ON sport_clubs(is_active);
CREATE INDEX IF NOT EXISTS idx_sport_matches_league ON sport_matches(league_code);
CREATE INDEX IF NOT EXISTS idx_sport_matches_kickoff ON sport_matches(kickoff);
CREATE INDEX IF NOT EXISTS idx_sport_matches_status ON sport_matches(status);
CREATE INDEX IF NOT EXISTS idx_sport_matches_published ON sport_matches(is_published);
CREATE INDEX IF NOT EXISTS idx_sport_odds_match ON sport_odds(match_id);
CREATE INDEX IF NOT EXISTS idx_sport_odds_market ON sport_odds(market_key);
