require('dotenv').config();
const dbModule = require('./database/db');
const db = dbModule.pool;

const defaultClubs = [
    // EPL
    ['football', 'EPL', 'English Premier League', 'ARS', 'Arsenal', 'England', '#EF0107', '#FFFFFF', 'solid'],
    ['football', 'EPL', 'English Premier League', 'LIV', 'Liverpool', 'England', '#C8102E', '#F6EB61', 'solid'],
    ['football', 'EPL', 'English Premier League', 'MCI', 'Man City', 'England', '#6CABDD', '#1C2C5B', 'solid'],
    ['football', 'EPL', 'English Premier League', 'CHE', 'Chelsea', 'England', '#034694', '#FFFFFF', 'solid'],
    ['football', 'EPL', 'English Premier League', 'TOT', 'Tottenham', 'England', '#132257', '#FFFFFF', 'solid'],
    ['football', 'EPL', 'English Premier League', 'MUN', 'Man United', 'England', '#DA291C', '#FBE122', 'solid'],
    ['football', 'EPL', 'English Premier League', 'NEW', 'Newcastle', 'England', '#241F20', '#FFFFFF', 'stripes'],
    ['football', 'EPL', 'English Premier League', 'AVL', 'Aston Villa', 'England', '#670E36', '#95BFE5', 'halves'],
    // La Liga
    ['football', 'LLG', 'Spain LaLiga', 'RMA', 'Real Madrid', 'Spain', '#FFFFFF', '#00529F', 'solid'],
    ['football', 'LLG', 'Spain LaLiga', 'BAR', 'Barcelona', 'Spain', '#A50044', '#004D98', 'stripes'],
    ['football', 'LLG', 'Spain LaLiga', 'ATM', 'Atletico', 'Spain', '#CB3524', '#FFFFFF', 'stripes'],
    ['football', 'LLG', 'Spain LaLiga', 'ATH', 'Athletic', 'Spain', '#EE2523', '#FFFFFF', 'solid'],
    ['football', 'LLG', 'Spain LaLiga', 'SEV', 'Sevilla', 'Spain', '#F0F0F0', '#D00027', 'solid'],
    // Serie A
    ['football', 'ISA', 'Italian Serie A', 'INT', 'Inter', 'Italy', '#0068A8', '#000000', 'stripes'],
    ['football', 'ISA', 'Italian Serie A', 'MIL', 'AC Milan', 'Italy', '#FB090B', '#000000', 'stripes'],
    ['football', 'ISA', 'Italian Serie A', 'JUV', 'Juventus', 'Italy', '#000000', '#FFFFFF', 'stripes'],
    ['football', 'ISA', 'Italian Serie A', 'NAP', 'Napoli', 'Italy', '#12A0D7', '#FFFFFF', 'solid'],
    ['football', 'ISA', 'Italian Serie A', 'ROM', 'Roma', 'Italy', '#8E1F2F', '#F0BC42', 'solid'],
    // UCL
    ['football', 'UCL', 'Champions League', 'BAY', 'Bayern', 'Germany', '#DC052D', '#0066B2', 'solid'],
    ['football', 'UCL', 'Champions League', 'PAR', 'PSG', 'France', '#004170', '#DA291C', 'sash'],
    ['football', 'UCL', 'Champions League', 'BEN', 'Benfica', 'Portugal', '#E00000', '#FFFFFF', 'solid'],
    ['football', 'UCL', 'Champions League', 'POR', 'Porto', 'Portugal', '#0B4EA2', '#FFFFFF', 'stripes'],
    // Ethiopian Premier League
    ['football', 'EPH', 'Ethiopian Premier League', 'ECO', 'Ethio Coffee', 'Ethiopia', '#1B7A3E', '#F2C230', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'STG', 'St George', 'Ethiopia', '#C8102E', '#FFFFFF', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'EIN', 'Ethio Insurance', 'Ethiopia', '#0B4EA2', '#FFFFFF', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'FAS', 'Fasil Kenema', 'Ethiopia', '#F2C230', '#1B7A3E', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'LEG', 'Legedadi', 'Ethiopia', '#1B7A3E', '#FFFFFF', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'WOL', 'Wolaita Dicha', 'Ethiopia', '#F2C230', '#1B7A3E', 'hoops'],
    ['football', 'EPH', 'Ethiopian Premier League', 'HAD', 'Hossana', 'Ethiopia', '#0B4EA2', '#F2C230', 'halves'],
    ['football', 'EPH', 'Ethiopian Premier League', 'POL', 'Debub Police', 'Ethiopia', '#1B3A6B', '#F2C230', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'ADM', 'Adama Kenema', 'Ethiopia', '#C8102E', '#1B3A6B', 'halves'],
    ['football', 'EPH', 'Ethiopian Premier League', 'ARB', 'Arba Minch', 'Ethiopia', '#1B7A3E', '#F2C230', 'stripes'],
    ['football', 'EPH', 'Ethiopian Premier League', 'GAM', 'Gambela', 'Ethiopia', '#0B4EA2', '#1B7A3E', 'halves'],
    ['football', 'EPH', 'Ethiopian Premier League', 'MEK', 'Mekelle', 'Ethiopia', '#7A1B3E', '#F2C230', 'solid'],
    ['football', 'EPH', 'Ethiopian Premier League', 'WLK', 'Wolkite', 'Ethiopia', '#1B3A6B', '#FFFFFF', 'stripes'],
    ['football', 'EPH', 'Ethiopian Premier League', 'DIR', 'Dire Dawa', 'Ethiopia', '#0B4EA2', '#C8102E', 'halves'],
    ['football', 'EPH', 'Ethiopian Premier League', 'ADD', 'Addis Ababa', 'Ethiopia', '#1B7A3E', '#FFFFFF', 'solid'],
];

async function seedClubs() {
    await db.query(`CREATE TABLE IF NOT EXISTS sport_clubs (
        id BIGSERIAL PRIMARY KEY,
        sport TEXT NOT NULL,
        league_code TEXT,
        league_name TEXT,
        club_code TEXT NOT NULL,
        club_name TEXT NOT NULL,
        country TEXT,
        primary_color VARCHAR(7),
        secondary_color VARCHAR(7),
        kit_type VARCHAR(20) DEFAULT 'solid',
        is_active INTEGER DEFAULT 1,
        created_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        UNIQUE(sport, club_code)
    )`);

    let count = 0;
    for (const club of defaultClubs) {
        await db.query(
            `INSERT INTO sport_clubs
             (sport, league_code, league_name, club_code, club_name, country, primary_color, secondary_color, kit_type, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 1)
             ON CONFLICT (sport, club_code) DO UPDATE SET
                 league_code = EXCLUDED.league_code,
                 league_name = EXCLUDED.league_name,
                 club_name = EXCLUDED.club_name,
                 country = EXCLUDED.country,
                 primary_color = EXCLUDED.primary_color,
                 secondary_color = EXCLUDED.secondary_color,
                 kit_type = EXCLUDED.kit_type,
                 is_active = 1,
                 updated_at = CURRENT_TIMESTAMP`,
            club
        );
        count++;
    }

    console.log(`Seeded ${count} clubs`);
    await dbModule.dbClose();
}

seedClubs().catch(error => {
    console.error('Club seeding failed:', error.message);
    process.exitCode = 1;
});
