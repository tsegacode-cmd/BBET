<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: POST, GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

// Database configuration
$host = 'localhost';
$dbname = 'kasa_games';
$username = 'root';
$password = '';

try {
    $pdo = new PDO("mysql:host=$host;dbname=$dbname;charset=utf8mb4", $username, $password);
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
} catch(PDOException $e) {
    echo json_encode(['success' => false, 'message' => 'Database connection failed: ' . $e->getMessage()]);
    exit;
}

$action = $_POST['action'] ?? $_GET['action'] ?? '';

// SIGNUP - Create new user
if ($action === 'signup') {
    $fullname = $_POST['fullname'] ?? '';
    $username = $_POST['username'] ?? '';
    $phone = $_POST['phone'] ?? '';
    $password = $_POST['password'] ?? '';
    
    // Validation
    if (empty($fullname) || empty($username) || empty($phone) || empty($password)) {
        echo json_encode(['success' => false, 'message' => 'All fields are required']);
        exit;
    }
    
    if (strlen($username) < 3) {
        echo json_encode(['success' => false, 'message' => 'Username must be at least 3 characters']);
        exit;
    }
    
    if (strlen($password) < 6) {
        echo json_encode(['success' => false, 'message' => 'Password must be at least 6 characters']);
        exit;
    }
    
    // Check if username already exists
    $stmt = $pdo->prepare("SELECT id FROM users WHERE username = ?");
    $stmt->execute([$username]);
    if ($stmt->fetch()) {
        echo json_encode(['success' => false, 'message' => 'Username already exists']);
        exit;
    }
    
    // Hash password
    $hashedPassword = password_hash($password, PASSWORD_DEFAULT);
    
    // Get initial fund settings from a config file or default to 0
    // You can store this in database or read from a config
    $initialBalance = 0;
    
    // Check if there's a settings file or use default
    $settingsFile = '../initial_fund_settings.json';
    if (file_exists($settingsFile)) {
        $settings = json_decode(file_get_contents($settingsFile), true);
        if ($settings && isset($settings['enabled']) && $settings['enabled'] === true) {
            $initialBalance = floatval($settings['amount'] ?? 0);
        }
    }
    
    // Insert new user with initial balance
    $stmt = $pdo->prepare("INSERT INTO users (fullname, username, phone, password, balance, created_at) VALUES (?, ?, ?, ?, ?, NOW())");
    
    if ($stmt->execute([$fullname, $username, $phone, $hashedPassword, $initialBalance])) {
        $userId = $pdo->lastInsertId();
        
        echo json_encode([
            'success' => true,
            'message' => 'Account created successfully',
            'user' => [
                'id' => $userId,
                'fullname' => $fullname,
                'username' => $username,
                'phone' => $phone,
                'balance' => $initialBalance,
                'email' => ''
            ]
        ]);
    } else {
        echo json_encode(['success' => false, 'message' => 'Failed to create account']);
    }
}

// LOGIN - Authenticate user
elseif ($action === 'login') {
    $usernameOrPhone = $_POST['username'] ?? '';
    $password = $_POST['password'] ?? '';
    
    if (empty($usernameOrPhone) || empty($password)) {
        echo json_encode(['success' => false, 'message' => 'All fields are required']);
        exit;
    }
    
    // Find user by username or phone
    $stmt = $pdo->prepare("SELECT * FROM users WHERE username = ? OR phone = ?");
    $stmt->execute([$usernameOrPhone, $usernameOrPhone]);
    $user = $stmt->fetch(PDO::FETCH_ASSOC);
    
    if (!$user) {
        echo json_encode(['success' => false, 'message' => 'Invalid username/phone or password']);
        exit;
    }
    
    // Verify password
    if (password_verify($password, $user['password'])) {
        echo json_encode([
            'success' => true,
            'message' => 'Login successful',
            'user' => [
                'id' => $user['id'],
                'fullname' => $user['fullname'],
                'username' => $user['username'],
                'phone' => $user['phone'],
                'balance' => $user['balance'],
                'email' => $user['email'] ?? ''
            ]
        ]);
    } else {
        echo json_encode(['success' => false, 'message' => 'Invalid username/phone or password']);
    }
}

// GET USER - Get user details
elseif ($action === 'getUser') {
    $userId = $_GET['userId'] ?? '';
    
    if (empty($userId)) {
        echo json_encode(['success' => false, 'message' => 'User ID required']);
        exit;
    }
    
    $stmt = $pdo->prepare("SELECT id, fullname, username, phone, email, balance, city, address, bank_account, wallet_account, created_at FROM users WHERE id = ?");
    $stmt->execute([$userId]);
    $user = $stmt->fetch(PDO::FETCH_ASSOC);
    
    if ($user) {
        echo json_encode(['success' => true, 'user' => $user]);
    } else {
        echo json_encode(['success' => false, 'message' => 'User not found']);
    }
}

// UPDATE USER - Update user profile
elseif ($action === 'updateUser') {
    $userId = $_POST['userId'] ?? '';
    $city = $_POST['city'] ?? '';
    $address = $_POST['address'] ?? '';
    $bankAccount = $_POST['bankAccount'] ?? '';
    $walletAccount = $_POST['walletAccount'] ?? '';
    
    if (empty($userId)) {
        echo json_encode(['success' => false, 'message' => 'User ID required']);
        exit;
    }
    
    $stmt = $pdo->prepare("UPDATE users SET city = ?, address = ?, bank_account = ?, wallet_account = ? WHERE id = ?");
    
    if ($stmt->execute([$city, $address, $bankAccount, $walletAccount, $userId])) {
        echo json_encode(['success' => true, 'message' => 'Profile updated successfully']);
    } else {
        echo json_encode(['success' => false, 'message' => 'Failed to update profile']);
    }
}

// LOGOUT CONFIRMATION - Check if user can safely logout
elseif ($action === 'logoutConfirm') {
    $userId = $_POST['userId'] ?? '';
    
    if (empty($userId)) {
        echo json_encode(['success' => false, 'message' => 'User ID required']);
        exit;
    }
    
    // Check for pending withdrawals
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM requests WHERE user_id = ? AND type = 'Withdrawal' AND status = 'pending'");
    $stmt->execute([$userId]);
    $pendingWithdrawals = $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    // Check for pending deposits
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM requests WHERE user_id = ? AND type = 'Deposit' AND status = 'pending'");
    $stmt->execute([$userId]);
    $pendingDeposits = $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    // Check for active game sessions (bingo, keno, spinwin)
    $activeGames = 0;
    
    // Check bingo rooms
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM bingo_rooms WHERE status = 'active' AND JSON_CONTAINS(players, CAST(? AS JSON))");
    $stmt->execute([$userId]);
    $activeGames += $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    // Check speed bingo rooms
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM speed_bingo_rooms WHERE status = 'active' AND JSON_CONTAINS(players, CAST(? AS JSON))");
    $stmt->execute([$userId]);
    $activeGames += $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    // Check spinwin rooms
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM spinwin_rooms WHERE status = 'active' AND JSON_CONTAINS(players, CAST(? AS JSON))");
    $stmt->execute([$userId]);
    $activeGames += $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    // Check for unread notifications that might be important
    $stmt = $pdo->prepare("SELECT COUNT(*) as count FROM notifications WHERE user_id = ? AND is_read = 0 AND type IN ('withdrawal_approved', 'deposit_approved', 'security_alert')");
    $stmt->execute([$userId]);
    $unreadImportant = $stmt->fetch(PDO::FETCH_ASSOC)['count'] ?? 0;
    
    $warnings = [];
    if ($pendingWithdrawals > 0) {
        $warnings[] = "You have $pendingWithdrawals pending withdrawal request(s). They will remain pending after logout.";
    }
    if ($pendingDeposits > 0) {
        $warnings[] = "You have $pendingDeposits pending deposit request(s). They will remain pending after logout.";
    }
    if ($activeGames > 0) {
        $warnings[] = "You have $activeGames active game session(s). You may lose progress if you logout now.";
    }
    if ($unreadImportant > 0) {
        $warnings[] = "You have $unreadImportant important unread notification(s). Consider reading them before logout.";
    }
    
    echo json_encode([
        'success' => true,
        'canLogout' => true,
        'warnings' => $warnings,
        'counts' => [
            'pendingWithdrawals' => $pendingWithdrawals,
            'pendingDeposits' => $pendingDeposits,
            'activeGames' => $activeGames,
            'unreadImportant' => $unreadImportant
        ]
    ]);
}

else {
    echo json_encode(['success' => false, 'message' => 'Invalid action']);
}
?>
