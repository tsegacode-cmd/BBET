<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE');
header('Access-Control-Allow-Headers: Content-Type');

// Database connection
$db_path = __DIR__ . '/../database/kasa_games.db';
$db = new SQLite3($db_path);

// Get request method
$method = $_SERVER['REQUEST_METHOD'];

// Handle preflight requests
if ($method === 'OPTIONS') {
    http_response_code(200);
    exit();
}

// GET - Fetch active promotions
if ($method === 'GET') {
    $today = CAST('Y-m-d' AS DATE);
    
    $query = "SELECT * FROM promotions 
              WHERE status = 'active' 
              AND start_date <= :today 
              AND end_date >= :today 
              ORDER BY created_at DESC";
    
    $stmt = $db->prepare($query);
    $stmt->bindValue(':today', $today, SQLITE3_TEXT);
    $result = $stmt->execute();
    
    $promotions = [];
    while ($row = $result->fetchArray(SQLITE3_ASSOC)) {
        $promotions[] = $row;
    }
    
    echo json_encode([
        'success' => true,
        'data' => $promotions,
        'count' => count($promotions)
    ]);
    exit();
}

// POST - Create new promotion
if ($method === 'POST') {
    $data = json_decode(file_get_contents('php://input'), true);
    
    // Validate required fields
    if (empty($data['title']) || empty($data['message']) || empty($data['type'])) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'error' => 'Title, message, and type are required'
        ]);
        exit();
    }
    
    // Set default dates if not provided
    if (empty($data['start_date'])) {
        $data['start_date'] = CAST('Y-m-d' AS DATE);
    }
    if (empty($data['end_date'])) {
        $data['end_date'] = date('Y-m-d', strtotime('+7 days'));
    }
    
    $query = "INSERT INTO promotions (title, message, type, image, sound, status, start_date, end_date, views) 
              VALUES (:title, :message, :type, :image, :sound, :status, :start_date, :end_date, 0)";
    
    $stmt = $db->prepare($query);
    $stmt->bindValue(':title', $data['title'], SQLITE3_TEXT);
    $stmt->bindValue(':message', $data['message'], SQLITE3_TEXT);
    $stmt->bindValue(':type', $data['type'], SQLITE3_TEXT);
    $stmt->bindValue(':image', $data['image'] ?? null, SQLITE3_TEXT);
    $stmt->bindValue(':sound', $data['sound'] ?? null, SQLITE3_TEXT);
    $stmt->bindValue(':status', $data['status'] ?? 'active', SQLITE3_TEXT);
    $stmt->bindValue(':start_date', $data['start_date'], SQLITE3_TEXT);
    $stmt->bindValue(':end_date', $data['end_date'], SQLITE3_TEXT);
    
    if ($stmt->execute()) {
        $id = $db->lastInsertRowID();
        
        echo json_encode([
            'success' => true,
            'message' => 'Promotion created successfully',
            'id' => $id
        ]);
    } else {
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'Failed to create promotion'
        ]);
    }
    exit();
}

// PUT - Update promotion
if ($method === 'PUT') {
    $data = json_decode(file_get_contents('php://input'), true);
    
    if (empty($data['id'])) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'error' => 'Promotion ID is required'
        ]);
        exit();
    }
    
    $query = "UPDATE promotions SET 
              title = :title,
              message = :message,
              type = :type,
              image = :image,
              sound = :sound,
              status = :status,
              start_date = :start_date,
              end_date = :end_date,
              updated_at = CURRENT_TIMESTAMP
              WHERE id = :id";
    
    $stmt = $db->prepare($query);
    $stmt->bindValue(':id', $data['id'], SQLITE3_INTEGER);
    $stmt->bindValue(':title', $data['title'], SQLITE3_TEXT);
    $stmt->bindValue(':message', $data['message'], SQLITE3_TEXT);
    $stmt->bindValue(':type', $data['type'], SQLITE3_TEXT);
    $stmt->bindValue(':image', $data['image'] ?? null, SQLITE3_TEXT);
    $stmt->bindValue(':sound', $data['sound'] ?? null, SQLITE3_TEXT);
    $stmt->bindValue(':status', $data['status'], SQLITE3_TEXT);
    $stmt->bindValue(':start_date', $data['start_date'], SQLITE3_TEXT);
    $stmt->bindValue(':end_date', $data['end_date'], SQLITE3_TEXT);
    
    if ($stmt->execute()) {
        echo json_encode([
            'success' => true,
            'message' => 'Promotion updated successfully'
        ]);
    } else {
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'Failed to update promotion'
        ]);
    }
    exit();
}

// DELETE - Delete promotion
if ($method === 'DELETE') {
    $data = json_decode(file_get_contents('php://input'), true);
    
    if (empty($data['id'])) {
        http_response_code(400);
        echo json_encode([
            'success' => false,
            'error' => 'Promotion ID is required'
        ]);
        exit();
    }
    
    $query = "DELETE FROM promotions WHERE id = :id";
    $stmt = $db->prepare($query);
    $stmt->bindValue(':id', $data['id'], SQLITE3_INTEGER);
    
    if ($stmt->execute()) {
        echo json_encode([
            'success' => true,
            'message' => 'Promotion deleted successfully'
        ]);
    } else {
        http_response_code(500);
        echo json_encode([
            'success' => false,
            'error' => 'Failed to delete promotion'
        ]);
    }
    exit();
}

http_response_code(405);
echo json_encode([
    'success' => false,
    'error' => 'Method not allowed'
]);
?>
