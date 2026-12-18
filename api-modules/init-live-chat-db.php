<?php
// Initialize Live Chat Database
header('Content-Type: application/json');

try {
    // Create database directory if it doesn't exist
    $dbDir = __DIR__ . '/../database';
    if (!file_exists($dbDir)) {
        mkdir($dbDir, 0777, true);
    }
    
    // Create database connection
    $dbPath = $dbDir . '/kasagames.db';
    $db = new SQLite3($dbPath);
    
    // Create live_chat table
    $db->exec('CREATE TABLE IF NOT EXISTS live_chat (
        id BIGSERIAL PRIMARY KEY,
        user_id TEXT NOT NULL,
        username TEXT NOT NULL,
        message TEXT NOT NULL,
        sender_type TEXT NOT NULL,
        timestamp TIMESTAMPTZ DEFAULT CURRENT_TIMESTAMP,
        is_read INTEGER DEFAULT 0,
        status TEXT DEFAULT "active"
    )');
    
    echo json_encode([
        'success' => true,
        'message' => 'Live chat database initialized successfully',
        'database_path' => $dbPath,
        'database_exists' => file_exists($dbPath),
        'database_writable' => is_writable($dbPath)
    ]);
    
} catch (Exception $e) {
    echo json_encode([
        'success' => false,
        'error' => $e->getMessage()
    ]);
}
?>
