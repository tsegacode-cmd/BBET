<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE');
header('Access-Control-Allow-Headers: Content-Type');

// Database connection - Using SQLite
$dbPath = __DIR__ . '/../database/kasa_games.db';

try {
    $pdo = new PDO("sqlite:$dbPath");
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
} catch(PDOException $e) {
    echo json_encode(['success' => false, 'message' => 'Database connection failed: ' . $e->getMessage()]);
    exit;
}

// Get request method
$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';

// Handle different actions
switch($action) {
    case 'save_equipment':
        saveEquipment($pdo);
        break;
    case 'save_prize':
        savePrize($pdo);
        break;
    case 'get_equipment':
        getEquipment($pdo);
        break;
    case 'get_prizes':
        getPrizes($pdo);
        break;
    case 'update_equipment':
        updateEquipment($pdo);
        break;
    case 'update_prize':
        updatePrize($pdo);
        break;
    case 'delete_equipment':
        deleteEquipment($pdo);
        break;
    case 'delete_prize':
        deletePrize($pdo);
        break;
    case 'toggle_visibility':
        toggleVisibility($pdo);
        break;
    case 'toggle_status':
        toggleStatus($pdo);
        break;
    default:
        echo json_encode(['success' => false, 'message' => 'Invalid action']);
}

// Save Equipment
function saveEquipment($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    
    $sql = "INSERT INTO lucky_equipment (name, category, image, value, entry_fee, max_target, current_participants, win_rate, description, visible, enabled, scheduled_date, created_at) 
            VALUES (:name, :category, :image, :value, :entry_fee, :max_target, :current_participants, :win_rate, :description, :visible, :enabled, :scheduled_date, NOW())";
    
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([
        ':name' => $data['name'],
        ':category' => $data['category'],
        ':image' => $data['image'] ?? '',
        ':value' => $data['value'],
        ':entry_fee' => $data['entryFee'],
        ':max_target' => $data['maxTarget'],
        ':current_participants' => $data['currentParticipants'] ?? 0,
        ':win_rate' => $data['winRate'] ?? 1,
        ':description' => $data['description'] ?? '',
        ':visible' => $data['visible'] ? 1 : 0,
        ':enabled' => $data['enabled'] ? 1 : 0,
        ':scheduled_date' => $data['scheduledDate'] ?? null
    ]);
    
    if ($result) {
        echo json_encode(['success' => true, 'message' => 'Equipment saved successfully', 'id' => $pdo->lastInsertId()]);
    } else {
        echo json_encode(['success' => false, 'message' => 'Failed to save equipment']);
    }
}

// Save Prize
function savePrize($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    
    $sql = "INSERT INTO lucky_prizes (name, type, image, value, entry_fee, max_target, current_participants, win_rate, description, visible, enabled, scheduled_date, created_at) 
            VALUES (:name, :type, :image, :value, :entry_fee, :max_target, :current_participants, :win_rate, :description, :visible, :enabled, :scheduled_date, NOW())";
    
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([
        ':name' => $data['name'],
        ':type' => $data['type'],
        ':image' => $data['image'] ?? '',
        ':value' => $data['value'],
        ':entry_fee' => $data['entryFee'],
        ':max_target' => $data['maxTarget'],
        ':current_participants' => $data['currentParticipants'] ?? 0,
        ':win_rate' => $data['winRate'] ?? 1,
        ':description' => $data['description'] ?? '',
        ':visible' => $data['visible'] ? 1 : 0,
        ':enabled' => $data['enabled'] ? 1 : 0,
        ':scheduled_date' => $data['scheduledDate'] ?? null
    ]);
    
    if ($result) {
        echo json_encode(['success' => true, 'message' => 'Prize saved successfully', 'id' => $pdo->lastInsertId()]);
    } else {
        echo json_encode(['success' => false, 'message' => 'Failed to save prize']);
    }
}

// Get Equipment
function getEquipment($pdo) {
    $sql = "SELECT * FROM lucky_equipment ORDER BY created_at DESC";
    $stmt = $pdo->query($sql);
    $equipment = $stmt->fetchAll(PDO::FETCH_ASSOC);
    
    echo json_encode(['success' => true, 'data' => $equipment]);
}

// Get Prizes
function getPrizes($pdo) {
    $sql = "SELECT * FROM lucky_prizes ORDER BY created_at DESC";
    $stmt = $pdo->query($sql);
    $prizes = $stmt->fetchAll(PDO::FETCH_ASSOC);
    
    echo json_encode(['success' => true, 'data' => $prizes]);
}

// Update Equipment
function updateEquipment($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    
    $sql = "UPDATE lucky_equipment SET 
            name = :name, 
            category = :category, 
            image = :image, 
            value = :value, 
            entry_fee = :entry_fee, 
            max_target = :max_target, 
            current_participants = :current_participants, 
            win_rate = :win_rate, 
            description = :description, 
            visible = :visible, 
            enabled = :enabled,
            scheduled_date = :scheduled_date
            WHERE id = :id";
    
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([
        ':id' => $data['id'],
        ':name' => $data['name'],
        ':category' => $data['category'],
        ':image' => $data['image'] ?? '',
        ':value' => $data['value'],
        ':entry_fee' => $data['entryFee'],
        ':max_target' => $data['maxTarget'],
        ':current_participants' => $data['currentParticipants'] ?? 0,
        ':win_rate' => $data['winRate'] ?? 1,
        ':description' => $data['description'] ?? '',
        ':visible' => $data['visible'] ? 1 : 0,
        ':enabled' => $data['enabled'] ? 1 : 0,
        ':scheduled_date' => $data['scheduledDate'] ?? null
    ]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Equipment updated' : 'Update failed']);
}

// Update Prize
function updatePrize($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    
    $sql = "UPDATE lucky_prizes SET 
            name = :name, 
            type = :type, 
            image = :image, 
            value = :value, 
            entry_fee = :entry_fee, 
            max_target = :max_target, 
            current_participants = :current_participants, 
            win_rate = :win_rate, 
            description = :description, 
            visible = :visible, 
            enabled = :enabled,
            scheduled_date = :scheduled_date
            WHERE id = :id";
    
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([
        ':id' => $data['id'],
        ':name' => $data['name'],
        ':type' => $data['type'],
        ':image' => $data['image'] ?? '',
        ':value' => $data['value'],
        ':entry_fee' => $data['entryFee'],
        ':max_target' => $data['maxTarget'],
        ':current_participants' => $data['currentParticipants'] ?? 0,
        ':win_rate' => $data['winRate'] ?? 1,
        ':description' => $data['description'] ?? '',
        ':visible' => $data['visible'] ? 1 : 0,
        ':enabled' => $data['enabled'] ? 1 : 0,
        ':scheduled_date' => $data['scheduledDate'] ?? null
    ]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Prize updated' : 'Update failed']);
}

// Delete Equipment
function deleteEquipment($pdo) {
    $id = $_GET['id'] ?? 0;
    
    $sql = "DELETE FROM lucky_equipment WHERE id = :id";
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([':id' => $id]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Equipment deleted' : 'Delete failed']);
}

// Delete Prize
function deletePrize($pdo) {
    $id = $_GET['id'] ?? 0;
    
    $sql = "DELETE FROM lucky_prizes WHERE id = :id";
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([':id' => $id]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Prize deleted' : 'Delete failed']);
}

// Toggle Visibility
function toggleVisibility($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    $table = $data['type'] === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    
    $sql = "UPDATE $table SET visible = NOT visible WHERE id = :id";
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([':id' => $data['id']]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Visibility toggled' : 'Toggle failed']);
}

// Toggle Status (Active/Inactive)
function toggleStatus($pdo) {
    $data = json_decode(file_get_contents('php://input'), true);
    $table = $data['type'] === 'equipment' ? 'lucky_equipment' : 'lucky_prizes';
    
    $sql = "UPDATE $table SET enabled = NOT enabled WHERE id = :id";
    $stmt = $pdo->prepare($sql);
    $result = $stmt->execute([':id' => $data['id']]);
    
    echo json_encode(['success' => $result, 'message' => $result ? 'Status toggled' : 'Toggle failed']);
}
?>
