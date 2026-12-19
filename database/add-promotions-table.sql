-- Add Promotions Table to existing database

CREATE TABLE IF NOT EXISTS promotions (
    id SERIAL PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    message TEXT NOT NULL,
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

CREATE INDEX IF NOT EXISTS idx_promotions_status ON promotions(status);
CREATE INDEX IF NOT EXISTS idx_promotions_dates ON promotions(start_date, end_date);

-- Insert sample promotion for testing
INSERT INTO promotions (title, message, type, status, start_date, end_date) 
VALUES (
    'ðŸŽ‰ Welcome!',
    'Get 100% bonus on your first deposit! Play Bingo and Kesh Kesh now!',
    'both',
    'active',
    CURRENT_DATE,
    CURRENT_DATE + INTERVAL '30 days'
);

