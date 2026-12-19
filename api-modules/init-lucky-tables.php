<?php
// Initialize Lucky Tables in SQLite Database
$dbPath = __DIR__ . '/../database/kasa_games.db';

try {
    $pdo = new PDO("sqlite:$dbPath");
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    
    echo "Connected to database: $dbPath\n\n";
    
    // Create Lucky Equipment Table
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS lucky_equipment (
            id BIGSERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            image TEXT,
            value REAL NOT NULL,
            entry_fee REAL NOT NULL,
            max_target INTEGER NOT NULL,
            current_participants INTEGER DEFAULT 0,
            win_rate INTEGER DEFAULT 1,
            description TEXT,
            visible INTEGER DEFAULT 1,
            enabled INTEGER DEFAULT 1,
            scheduled_date TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    ");
    echo "✅ lucky_equipment table created\n";
    
    // Create Lucky Prizes Table
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS lucky_prizes (
            id BIGSERIAL PRIMARY KEY,
            name TEXT NOT NULL,
            type TEXT NOT NULL,
            image TEXT,
            value REAL NOT NULL,
            entry_fee REAL NOT NULL,
            max_target INTEGER NOT NULL,
            current_participants INTEGER DEFAULT 0,
            win_rate INTEGER DEFAULT 1,
            description TEXT,
            visible INTEGER DEFAULT 1,
            enabled INTEGER DEFAULT 1,
            scheduled_date TEXT,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT DEFAULT CURRENT_TIMESTAMP
        )
    ");
    echo "✅ lucky_prizes table created\n";
    
    // Create Lucky Participants Table
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS lucky_participants (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
            item_id BIGINT NOT NULL,
            ticket_number TEXT NOT NULL,
            entry_date TEXT DEFAULT CURRENT_TIMESTAMP,
            status TEXT DEFAULT 'pending' CHECK(status IN ('pending','won','lost')),
            UNIQUE(item_type, item_id, ticket_number)
        )
    ");
    echo "✅ lucky_participants table created\n";
    
    // Create Lucky Winners Table
    $pdo->exec("
        CREATE TABLE IF NOT EXISTS lucky_winners (
            id BIGSERIAL PRIMARY KEY,
            user_id BIGINT NOT NULL,
            item_type TEXT NOT NULL CHECK(item_type IN ('equipment','prize')),
            item_id BIGINT NOT NULL,
            ticket_number TEXT NOT NULL,
            prize_value REAL NOT NULL,
            win_date TEXT DEFAULT CURRENT_TIMESTAMP,
            claimed INTEGER DEFAULT 0
        )
    ");
    echo "✅ lucky_winners table created\n";
    
    echo "\n✅ All Lucky tables initialized successfully!\n";
    
} catch(PDOException $e) {
    echo "❌ Error: " . $e->getMessage() . "\n";
}
?>
