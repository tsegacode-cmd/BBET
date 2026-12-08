<?php
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type, Authorization');

if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(200);
    exit;
}

$dbPath = __DIR__ . '/../database/kasa_games.db';

try {
    $pdo = new PDO("sqlite:$dbPath");
    $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
    $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);

    $pdo->exec("CREATE TABLE IF NOT EXISTS sport_clubs (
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
    )");
} catch(PDOException $e) {
    echo json_encode(['success' => false, 'message' => 'Database connection failed: ' . $e->getMessage()]);
    exit;
}

$method = $_SERVER['REQUEST_METHOD'];
$action = $_GET['action'] ?? '';
$id = $_GET['id'] ?? null;

function sendResponse($success, $data = null, $message = '') {
    $response = ['success' => $success];
    if ($message) $response['message'] = $message;
    if ($data) $response['data'] = $data;
    echo json_encode($response);
    exit;
}

function getJsonBody() {
    return json_decode(file_get_contents('php://input'), true);
}

function getSportSettings($pdo, $scopeType = 'global', $scopeValue = 'global') {
    $stmt = $pdo->prepare("SELECT * FROM sport_settings WHERE scope_type = ? AND scope_value = ?");
    $stmt->execute([$scopeType, $scopeValue]);
    return $stmt->fetch();
}

function calculateRtpAndOdds($baseOdds, $currentRtp, $targetRtp) {
    $margin = 5.0;
    $currentHouseEdge = 100 - $currentRtp;
    $targetHouseEdge = 100 - $targetRtp;
    $adjustment = $targetHouseEdge - $currentHouseEdge;
    $adjustedOdds = $baseOdds * (1 - $adjustment / 100);
    return max(1.01, round($adjustedOdds, 2));
}

// MATCHES CRUD
if ($action === 'getMatches') {
    $sport = $_GET['sport'] ?? '';
    $league = $_GET['league'] ?? '';
    $status = $_GET['status'] ?? '';
    $published = $_GET['published'] ?? null;
    $page = intval($_GET['page'] ?? 1);
    $limit = intval($_GET['limit'] ?? 50);
    $offset = ($page - 1) * $limit;

    $sql = "SELECT * FROM sport_matches WHERE 1=1";
    $params = [];

    if ($sport) { $sql .= " AND sport = ?"; $params[] = $sport; }
    if ($league) { $sql .= " AND league_code = ?"; $params[] = $league; }
    if ($status) { $sql .= " AND status = ?"; $params[] = $status; }
    if ($published !== null && $published !== '') { $sql .= " AND is_published = ?"; $params[] = intval($published); }

    $sql .= " ORDER BY kickoff ASC LIMIT ? OFFSET ?";
    $params[] = $limit;
    $params[] = $offset;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $matches = $stmt->fetchAll();

    sendResponse(true, $matches);
}

if ($action === 'getMatch' && $id) {
    $stmt = $pdo->prepare("SELECT * FROM sport_matches WHERE id = ?");
    $stmt->execute([$id]);
    $match = $stmt->fetch();

    if (!$match) sendResponse(false, null, 'Match not found');

    $stmt = $pdo->prepare("SELECT * FROM sport_odds WHERE match_id = ?");
    $stmt->execute([$id]);
    $odds = $stmt->fetchAll();

    $match['odds'] = $odds;
    sendResponse(true, $match);
}

if ($method === 'POST' && $action === 'createMatch') {
    $data = getJsonBody();

    $required = ['sport', 'league_code', 'league_name', 'home_team_code', 'home_team_name', 'away_team_code', 'away_team_name', 'kickoff'];
    foreach ($required as $field) {
        if (empty($data[$field])) sendResponse(false, null, "Missing required field: $field");
    }

    $stmt = $pdo->prepare("INSERT INTO sport_matches (sport, league_code, league_name, home_team_code, home_team_name, away_team_code, away_team_name, home_team_rating, away_team_rating, kickoff, status, phase, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', 'pre', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)");

    $result = $stmt->execute([
        $data['sport'],
        $data['league_code'],
        $data['league_name'],
        $data['home_team_code'],
        $data['home_team_name'],
        $data['away_team_code'],
        $data['away_team_name'],
        $data['home_team_rating'] ?? 70,
        $data['away_team_rating'] ?? 70,
        $data['kickoff']
    ]);

    if (!$result) sendResponse(false, null, 'Failed to create match');

    $matchId = $pdo->lastInsertId();

    if (!empty($data['odds'])) {
        $stmt = $pdo->prepare("INSERT INTO sport_odds (match_id, market_key, pick_key, pick_label, odds_value, is_active) VALUES (?, ?, ?, ?, ?, 1)");
        foreach ($data['odds'] as $odd) {
            $stmt->execute([
                $matchId,
                $odd['market_key'],
                $odd['pick_key'],
                $odd['pick_label'],
                $odd['odds_value']
            ]);
        }
    }

    sendResponse(true, ['id' => $matchId], 'Match created successfully');
}

if ($method === 'PUT' && $action === 'updateMatch' && $id) {
    $data = getJsonBody();
    $allowed = ['sport', 'league_code', 'league_name', 'home_team_code', 'home_team_name', 'away_team_code', 'away_team_name', 'home_team_rating', 'away_team_rating', 'kickoff', 'home_score', 'away_score', 'winner', 'status', 'phase', 'metadata'];

    $fields = [];
    $params = [];
    foreach ($allowed as $field) {
        if (isset($data[$field])) {
            $fields[] = "$field = ?";
            $params[] = $data[$field];
        }
    }
    $fields[] = "updated_at = CURRENT_TIMESTAMP";
    $params[] = $id;

    $stmt = $pdo->prepare("UPDATE sport_matches SET " . implode(', ', $fields) . " WHERE id = ?");
    $result = $stmt->execute($params);

    sendResponse($result, null, $result ? 'Match updated' : 'Update failed');
}

if ($method === 'DELETE' && $action === 'deleteMatch' && $id) {
    $stmt = $pdo->prepare("DELETE FROM sport_matches WHERE id = ?");
    $result = $stmt->execute([$id]);
    sendResponse($result, null, $result ? 'Match deleted' : 'Delete failed');
}

if ($action === 'publishMatch' && $id) {
    $stmt = $pdo->prepare("UPDATE sport_matches SET is_published = 1, published_at = CURRENT_TIMESTAMP, status = 'scheduled', updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    $result = $stmt->execute([$id]);

    if ($result) {
        $stmt = $pdo->prepare("SELECT * FROM sport_matches WHERE id = ?");
        $stmt->execute([$id]);
        $match = $stmt->fetch();

        sendResponse(true, $match, 'Match published successfully');
    }
    sendResponse(false, null, 'Publish failed');
}

if ($action === 'unpublishMatch' && $id) {
    $stmt = $pdo->prepare("UPDATE sport_matches SET is_published = 0, published_at = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    $result = $stmt->execute([$id]);
    sendResponse($result, null, $result ? 'Match unpublished' : 'Unpublish failed');
}

if ($action === 'startMatch' && $id) {
    $stmt = $pdo->prepare("UPDATE sport_matches SET status = 'live', phase = 'live', home_score = 0, away_score = 0, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    $result = $stmt->execute([$id]);

    if ($result) {
        $stmt = $pdo->prepare("SELECT * FROM sport_matches WHERE id = ?");
        $stmt->execute([$id]);
        $match = $stmt->fetch();

        $liveEventStmt = $pdo->prepare("INSERT INTO sport_live_events (match_id, event_type, minute, team, description, home_score, away_score) VALUES (?, 'kickoff', 0, NULL, 'Match started', 0, 0)");
        $liveEventStmt->execute([$id]);

        sendResponse(true, $match, 'Match started');
    }
    sendResponse(false, null, 'Failed to start match');
}

if ($action === 'endMatch' && $id) {
    $data = getJsonBody();
    $winner = $data['winner'] ?? null;

    $stmt = $pdo->prepare("UPDATE sport_matches SET status = 'ended', phase = 'ended', updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    $result = $stmt->execute([$id]);

    if ($result) {
        $stmt = $pdo->prepare("SELECT * FROM sport_matches WHERE id = ?");
        $stmt->execute([$id]);
        $match = $stmt->fetch();

        sendResponse(true, $match, 'Match ended');
    }
    sendResponse(false, null, 'Failed to end match');
}

if ($action === 'settleMatch' && $id) {
    $data = getJsonBody();

    $stmt = $pdo->prepare("UPDATE sport_matches SET status = 'settled', settled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
    $result = $stmt->execute([$id]);

    if ($result) {
        $resultStmt = $pdo->prepare("INSERT INTO sport_results (match_id, home_score, away_score, winner, half_time_home_score, half_time_away_score, corners_home, corners_away, cards_yellow_home, cards_yellow_away, cards_red_home, cards_red_away, handballs_home, handballs_away, stats_json, settled_at, settled_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, ?) ON CONFLICT (match_id) DO UPDATE SET home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score, winner = EXCLUDED.winner, half_time_home_score = EXCLUDED.half_time_home_score, half_time_away_score = EXCLUDED.half_time_away_score, corners_home = EXCLUDED.corners_home, corners_away = EXCLUDED.corners_away, cards_yellow_home = EXCLUDED.cards_yellow_home, cards_yellow_away = EXCLUDED.cards_yellow_away, cards_red_home = EXCLUDED.cards_red_home, cards_red_away = EXCLUDED.cards_red_away, handballs_home = EXCLUDED.handballs_home, handballs_away = EXCLUDED.handballs_away, stats_json = EXCLUDED.stats_json, settled_at = EXCLUDED.settled_at, settled_by = EXCLUDED.settled_by");

        $statsJson = json_encode($data['stats'] ?? []);
        $resultStmt->execute([
            $id,
            $data['home_score'],
            $data['away_score'],
            $data['winner'],
            $data['half_time_home_score'] ?? 0,
            $data['half_time_away_score'] ?? 0,
            $data['corners_home'] ?? 0,
            $data['corners_away'] ?? 0,
            $data['cards_yellow_home'] ?? 0,
            $data['cards_yellow_away'] ?? 0,
            $data['cards_red_home'] ?? 0,
            $data['cards_red_away'] ?? 0,
            $data['handballs_home'] ?? 0,
            $data['handballs_away'] ?? 0,
            $statsJson,
            $data['settled_by'] ?? 'admin'
        ]);

        $stmt = $pdo->prepare("SELECT * FROM sport_matches WHERE id = ?");
        $stmt->execute([$id]);
        $match = $stmt->fetch();

        sendResponse(true, $match, 'Match settled successfully');
    }
    sendResponse(false, null, 'Settlement failed');
}

if ($action === 'getPublishedMatches') {
    $sport = $_GET['sport'] ?? '';
    $league = $_GET['league'] ?? '';
    $limit = intval($_GET['limit'] ?? 50);

    $sql = "SELECT * FROM sport_matches WHERE is_published = 1 AND status IN ('scheduled', 'live')";
    $params = [];

    if ($sport) { $sql .= " AND sport = ?"; $params[] = $sport; }
    if ($league) { $sql .= " AND league_code = ?"; $params[] = $league; }

    $sql .= " ORDER BY kickoff ASC LIMIT ?";
    $params[] = $limit;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $matches = $stmt->fetchAll();

    foreach ($matches as &$match) {
        $stmt = $pdo->prepare("SELECT * FROM sport_odds WHERE match_id = ? AND is_active = 1");
        $stmt->execute([$match['id']]);
        $match['odds'] = $stmt->fetchAll();
    }

    sendResponse(true, $matches);
}

// ODDS CRUD
if ($action === 'getOdds' && $id) {
    $stmt = $pdo->prepare("SELECT * FROM sport_odds WHERE match_id = ?");
    $stmt->execute([$id]);
    sendResponse(true, $stmt->fetchAll());
}

if ($method === 'POST' && $action === 'createOdds') {
    $data = getJsonBody();
    $stmt = $pdo->prepare("INSERT INTO sport_odds (id, match_id, market_key, pick_key, pick_label, odds_value, is_active) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET match_id = EXCLUDED.match_id, market_key = EXCLUDED.market_key, pick_key = EXCLUDED.pick_key, pick_label = EXCLUDED.pick_label, odds_value = EXCLUDED.odds_value, is_active = EXCLUDED.is_active");
    $id = bin2hex(random_bytes(16));
    $result = $stmt->execute([
        $id,
        $data['match_id'],
        $data['market_key'],
        $data['pick_key'],
        $data['pick_label'],
        $data['odds_value'],
        $data['is_active'] ?? 1
    ]);
    sendResponse($result, null, $result ? 'Odds created' : 'Failed to create odds');
}

if ($method === 'PUT' && $action === 'updateOdds' && $id) {
    $data = getJsonBody();
    $allowed = ['odds_value', 'is_active', 'pick_label'];

    $fields = [];
    $params = [];
    foreach ($allowed as $field) {
        if (isset($data[$field])) {
            $fields[] = "$field = ?";
            $params[] = $data[$field];
        }
    }
    $fields[] = "updated_at = CURRENT_TIMESTAMP";
    $params[] = $id;

    $stmt = $pdo->prepare("UPDATE sport_odds SET " . implode(', ', $fields) . " WHERE id = ?");
    $result = $stmt->execute($params);
    sendResponse($result, null, $result ? 'Odds updated' : 'Update failed');
}

if ($method === 'DELETE' && $action === 'deleteOdds' && $id) {
    $stmt = $pdo->prepare("DELETE FROM sport_odds WHERE id = ?");
    $result = $stmt->execute([$id]);
    sendResponse($result, null, $result ? 'Odds deleted' : 'Delete failed');
}

if ($action === 'adjustOdds' && $id) {
    $data = getJsonBody();
    $matchId = $data['match_id'] ?? null;
    $marketKey = $data['market_key'] ?? null;

    if (!$matchId) sendResponse(false, null, 'Match ID required');

    $stmt = $pdo->prepare("SELECT SUM(odds_value) as total_odds FROM sport_odds WHERE match_id = ? AND is_active = 1");
    $stmt->execute([$matchId]);
    $totalOdds = $stmt->fetch();

    if ($totalOdds && $totalOdds['total_odds'] > 0) {
        $currentRtp = 95.0;
        $targetRtp = $data['target_rtp'] ?? 95.0;

        if ($marketKey) {
            $stmt = $pdo->prepare("SELECT * FROM sport_odds WHERE match_id = ? AND market_key = ? AND is_active = 1");
            $stmt->execute([$matchId, $marketKey]);
            $odds = $stmt->fetchAll();

            foreach ($odds as $odd) {
                $newOdds = calculateRtpAndOdds($odd['odds_value'], $currentRtp, $targetRtp);
                $stmt = $pdo->prepare("UPDATE sport_odds SET odds_value = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
                $stmt->execute([$newOdds, $odd['id']]);
            }
        }
    }

    sendResponse(true, null, 'Odds adjusted');
}

// LEAGUES
if ($method === 'GET' && $action === 'getLeagues') {
    $sport = $_GET['sport'] ?? '';
    $sql = "SELECT DISTINCT league_code, league_name FROM sport_matches";
    $params = [];
    if ($sport) { $sql .= " WHERE sport = ?"; $params[] = $sport; }
    $sql .= " ORDER BY league_name";

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $leagues = $stmt->fetchAll();
    sendResponse(true, $leagues);
}

// CLUBS
if ($method === 'GET' && $action === 'getClubs') {
    $sport = $_GET['sport'] ?? '';
    $leagueCode = $_GET['league_code'] ?? '';
    $search = $_GET['search'] ?? '';
    $limit = intval($_GET['limit'] ?? 200);

    $sql = "SELECT * FROM sport_clubs WHERE is_active = 1";
    $params = [];
    if ($sport) { $sql .= " AND sport = ?"; $params[] = $sport; }
    if ($leagueCode) { $sql .= " AND league_code = ?"; $params[] = $leagueCode; }
    if ($search) { $sql .= " AND (club_name LIKE ? OR club_code LIKE ?)"; $params[] = "%$search%"; $params[] = "%$search%"; }
    $sql .= " ORDER BY club_name ASC LIMIT ?";
    $params[] = $limit;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $clubs = $stmt->fetchAll();
    sendResponse(true, $clubs);
}

if ($method === 'POST' && $action === 'createClub') {
    $data = getJsonBody();
    $required = ['sport', 'club_code', 'club_name'];
    foreach ($required as $field) {
        if (empty($data[$field])) sendResponse(false, null, "Missing required field: $field");
    }

    $stmt = $pdo->prepare("INSERT INTO sport_clubs (sport, league_code, league_name, club_code, club_name, country, primary_color, secondary_color, kit_type, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sport, club_code) DO UPDATE SET league_code = EXCLUDED.league_code, league_name = EXCLUDED.league_name, club_name = EXCLUDED.club_name, country = EXCLUDED.country, primary_color = EXCLUDED.primary_color, secondary_color = EXCLUDED.secondary_color, kit_type = EXCLUDED.kit_type, is_active = EXCLUDED.is_active");
    $result = $stmt->execute([
        $data['sport'],
        $data['league_code'] ?? null,
        $data['league_name'] ?? null,
        strtoupper($data['club_code']),
        $data['club_name'],
        $data['country'] ?? null,
        $data['primary_color'] ?? '#334155',
        $data['secondary_color'] ?? '#94a3b8',
        $data['kit_type'] ?? 'solid',
        1
    ]);

    if (!$result) sendResponse(false, null, 'Failed to create club');

    $clubId = $pdo->lastInsertId();
    $stmt = $pdo->prepare("SELECT * FROM sport_clubs WHERE id = ?");
    $stmt->execute([$clubId]);
    sendResponse(true, $stmt->fetch(), 'Club created successfully');
}

if ($method === 'GET' && $action === 'getClub' && $id) {
    $stmt = $pdo->prepare("SELECT * FROM sport_clubs WHERE id = ?");
    $stmt->execute([$id]);
    $club = $stmt->fetch();
    if (!$club) sendResponse(false, null, 'Club not found');
    sendResponse(true, $club);
}

if ($method === 'PUT' && $action === 'updateClub' && $id) {
    $data = getJsonBody();
    $allowed = ['sport', 'league_code', 'league_name', 'club_code', 'club_name', 'country', 'primary_color', 'secondary_color', 'kit_type', 'is_active'];
    $fields = [];
    $params = [];
    foreach ($allowed as $field) {
        if (isset($data[$field])) {
            $fields[] = "$field = ?";
            $params[] = $data[$field];
        }
    }
    $fields[] = "updated_at = CURRENT_TIMESTAMP";
    $params[] = $id;

    $stmt = $pdo->prepare("UPDATE sport_clubs SET " . implode(', ', $fields) . " WHERE id = ?");
    $result = $stmt->execute($params);
    sendResponse($result, null, $result ? 'Club updated' : 'Update failed');
}

if ($method === 'DELETE' && $action === 'deleteClub' && $id) {
    $stmt = $pdo->prepare("DELETE FROM sport_clubs WHERE id = ?");
    $result = $stmt->execute([$id]);
    sendResponse($result, null, $result ? 'Club deleted' : 'Delete failed');
}

// SETTINGS CRUD
if ($action === 'getSettings') {
    $scopeType = $_GET['scope_type'] ?? 'global';
    $scopeValue = $_GET['scope_value'] ?? 'global';

    $settings = getSportSettings($pdo, $scopeType, $scopeValue);
    sendResponse(true, $settings ?: []);
}

if ($method === 'POST' && $action === 'saveSettings') {
    $data = getJsonBody();

    $stmt = $pdo->prepare("INSERT INTO sport_settings (scope_type, scope_value, rtp_target, profit_margin, min_bet, max_bet, auto_adjust_enabled, auto_target_rtp, auto_step, commission, is_enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT (scope_type, scope_value) DO UPDATE SET rtp_target = EXCLUDED.rtp_target, profit_margin = EXCLUDED.profit_margin, min_bet = EXCLUDED.min_bet, max_bet = EXCLUDED.max_bet, auto_adjust_enabled = EXCLUDED.auto_adjust_enabled, auto_target_rtp = EXCLUDED.auto_target_rtp, auto_step = EXCLUDED.auto_step, commission = EXCLUDED.commission, is_enabled = EXCLUDED.is_enabled, updated_at = EXCLUDED.updated_at");

    $result = $stmt->execute([
        $data['scope_type'] ?? 'global',
        $data['scope_value'] ?? 'global',
        $data['rtp_target'] ?? 95.0,
        $data['profit_margin'] ?? 5.0,
        $data['min_bet'] ?? 1.0,
        $data['max_bet'] ?? 10000.0,
        $data['auto_adjust_enabled'] ?? 0,
        $data['auto_target_rtp'] ?? 95.0,
        $data['auto_step'] ?? 1.0,
        $data['commission'] ?? 0.0,
        $data['is_enabled'] ?? 1
    ]);

    sendResponse($result, null, $result ? 'Settings saved' : 'Save failed');
}

if ($method === 'GET' && $action === 'getSports') {
    $stmt = $pdo->query("SELECT DISTINCT sport FROM sport_matches ORDER BY sport");
    $sports = $stmt->fetchAll(PDO::FETCH_COLUMN);
    sendResponse(true, $sports);
}

if ($method === 'GET' && $action === 'getLeagues') {
    $sport = $_GET['sport'] ?? '';
    $sql = "SELECT DISTINCT league_code, league_name FROM sport_matches";
    $params = [];
    if ($sport) { $sql .= " WHERE sport = ?"; $params[] = $sport; }
    $sql .= " ORDER BY league_name";

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    $leagues = $stmt->fetchAll();
    sendResponse(true, $leagues);
}

if ($action === 'getStatistics') {
    $stats = [];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_matches WHERE status != 'cancelled'");
    $stats['total_matches'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_matches WHERE is_published = 1");
    $stats['published_matches'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_matches WHERE status = 'live'");
    $stats['live_matches'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_bets WHERE status = 'open'");
    $stats['open_bets'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_bets WHERE status = 'won'");
    $stats['won_bets'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT SUM(potential_win) as total FROM sport_bets WHERE status = 'won'");
    $stats['total_payout'] = $stmt->fetch()['total'] ?? 0;

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_matches WHERE status = 'ended'");
    $stats['ended_matches'] = $stmt->fetch()['total'];

    $stmt = $pdo->query("SELECT COUNT(*) as total FROM sport_matches WHERE status = 'settled'");
    $stats['settled_matches'] = $stmt->fetch()['total'];

    sendResponse(true, $stats);
}

// LIVE EVENTS
if ($action === 'getLiveEvents' && $id) {
    $stmt = $pdo->prepare("SELECT * FROM sport_live_events WHERE match_id = ? ORDER BY minute ASC, created_at ASC");
    $stmt->execute([$id]);
    $events = $stmt->fetchAll();
    sendResponse(true, $events);
}

if ($method === 'POST' && $action === 'addLiveEvent') {
    $data = getJsonBody();
    $stmt = $pdo->prepare("INSERT INTO sport_live_events (match_id, event_type, minute, team, player_name, description, home_score, away_score) VALUES (?, ?, ?, ?, ?, ?, ?, ?)");

    $result = $stmt->execute([
        $data['match_id'],
        $data['event_type'],
        $data['minute'],
        $data['team'] ?? null,
        $data['player_name'] ?? null,
        $data['description'] ?? null,
        $data['home_score'] ?? 0,
        $data['away_score'] ?? 0
    ]);

    if ($result) {
        $eventId = $pdo->lastInsertId();
        $stmt = $pdo->prepare("SELECT * FROM sport_live_events WHERE id = ?");
        $stmt->execute([$eventId]);
        sendResponse(true, $stmt->fetch(), 'Live event added');
    }
    sendResponse(false, null, 'Failed to add live event');
}

// BETS
if ($action === 'getBets') {
    $matchId = $_GET['match_id'] ?? null;
    $userId = $_GET['user_id'] ?? null;
    $status = $_GET['status'] ?? '';
    $page = intval($_GET['page'] ?? 1);
    $limit = intval($_GET['limit'] ?? 50);
    $offset = ($page - 1) * $limit;

    $sql = "SELECT * FROM sport_bets WHERE 1=1";
    $params = [];
    if ($matchId) { $sql .= " AND match_id = ?"; $params[] = $matchId; }
    if ($userId) { $sql .= " AND user_id = ?"; $params[] = $userId; }
    if ($status) { $sql .= " AND status = ?"; $params[] = $status; }

    $sql .= " ORDER BY created_at DESC LIMIT ? OFFSET ?";
    $params[] = $limit;
    $params[] = $offset;

    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);
    sendResponse(true, $stmt->fetchAll());
}

if ($action === 'getMatchBets' && $id) {
    $stmt = $pdo->prepare("SELECT sb.*, u.username FROM sport_bets sb LEFT JOIN users u ON sb.user_id = u.id WHERE sb.match_id = ? ORDER BY sb.created_at DESC");
    $stmt->execute([$id]);
    sendResponse(true, $stmt->fetchAll());
}

// AUTO SETTLEMENT
if ($action === 'autoSettleMatches') {
    $stmt = $pdo->prepare("SELECT sm.*, sr.winner as result_winner FROM sport_matches sm LEFT JOIN sport_results sr ON sm.id = sr.match_id WHERE sm.status = 'ended' AND sr.id IS NULL");
    $stmt->execute();
    $toSettle = $stmt->fetchAll();

    $settled = 0;
    foreach ($toSettle as $match) {
        $stmt = $pdo->prepare("UPDATE sport_matches SET status = 'settled', settled_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP WHERE id = ?");
        if ($stmt->execute([$match['id']])) {
            $stmt = $pdo->prepare("INSERT INTO sport_results (match_id, home_score, away_score, winner, settled_at, settled_by) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, 'auto')");
            $stmt->execute([$match['id'], $match['home_score'], $match['away_score'], $match['winner'] ?? 'draw']);
            $settled++;
        }
    }

    sendResponse(true, ['settled_count' => $settled], "Settled $settled matches");
}

else {
    sendResponse(false, null, 'Invalid action');
}

?>