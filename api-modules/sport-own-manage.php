<?php
require_once __DIR__ . '/../database/db.php';

header('Content-Type: application/json');
$method = $_SERVER['REQUEST_METHOD'];
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$path = str_replace('/api/sport-own-manage', '', $path);

$db = Database::getInstance()->getConnection();

function respond($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function getJsonBody() {
    $input = file_get_contents('php://input');
    $data = json_decode($input, true);
    return is_array($data) ? $data : [];
}

function getAuthUser() {
    $token = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['HTTP_X_AUTH_TOKEN'] ?? '');
    if (!$token && isset($_COOKIE['auth_token'])) {
        $token = $_COOKIE['auth_token'];
    }
    if (!$token) {
        return null;
    }
    $stmt = $GLOBALS['db']->prepare('SELECT u.* FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ? AND t.expires_at > CURRENT_TIMESTAMP');
    $stmt->execute([$token]);
    $user = $stmt->fetch(PDO::FETCH_ASSOC);
    return $user ?: null;
}

function requireAuth() {
    $user = getAuthUser();
    if (!$user) {
        respond(['success' => false, 'error' => 'Unauthorized'], 401);
    }
    return $user;
}

if ($method === 'OPTIONS') {
    respond(['success' => true]);
}

if ($path === '/publish' || strpos($path, '/publish') !== false) {
    $user = requireAuth();

    if ($method !== 'POST') {
        respond(['success' => false, 'error' => 'Method not allowed'], 405);
    }

    $body = getJsonBody();
    $matchIds = isset($body['match_ids']) && is_array($body['match_ids']) ? $body['match_ids'] : [];
    $includeOdds = !empty($body['include_odds']);
    $notify = !empty($body['notify']);
    $publishedAt = $body['published_at'] ?? CAST('Y-m-d H:i:s' AS DATE);

    if (!$matchIds) {
        respond(['success' => false, 'error' => 'match_ids required'], 400);
    }

    $placeholders = implode(',', array_fill(0, count($matchIds), '?'));

    $stmt = $db->prepare("UPDATE sport_matches SET is_published = 1, published_at = ?, status = 'published', updated_at = ? WHERE id IN ($placeholders)");
    $params = array_merge([$publishedAt, CAST('Y-m-d H:i:s' AS DATE)], $matchIds);
    $stmt->execute($params);

    $published = $stmt->rowCount();

    if ($includeOdds) {
        $stmtOdds = $db->prepare("UPDATE sport_odds SET is_active = 1, updated_at = ? WHERE match_id IN ($placeholders)");
        $stmtOdds->execute(array_merge([CAST('Y-m-d H:i:s' AS DATE)], $matchIds));
    }

    respond([
        'success' => true,
        'published' => $published,
        'message' => "Published $published match(es) to main page"
    ]);
}

if ($path === '/leagues' || strpos($path, '/leagues') !== false) {
    $user = requireAuth();

    // Extract league ID from path if present (e.g., /leagues/123)
    $leagueId = null;
    if (preg_match('/^\/leagues\/([^\/]+)$/', $path, $matches)) {
        $leagueId = $matches[1];
    }

    if ($method === 'GET') {
        if ($leagueId) {
            // Get single league
            $stmt = $db->prepare('SELECT * FROM sport_leagues WHERE id = ?');
            $stmt->execute([$leagueId]);
            $league = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($league) {
                respond(['success' => true, 'data' => $league]);
            } else {
                respond(['success' => false, 'error' => 'League not found'], 404);
            }
        } else {
            // List leagues with search and filters
            $search = $_GET['search'] ?? '';
            $country = $_GET['country'] ?? '';
            $continent = $_GET['continent'] ?? '';
            $tier = $_GET['tier'] ?? '';
            $sport = $_GET['sport'] ?? 'football';
            $type = $_GET['type'] ?? '';
            $active = $_GET['active'] ?? '1';
            $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 100;
            $offset = isset($_GET['offset']) ? (int)$_GET['offset'] : 0;

            $where = ['1=1'];
            $params = [];

            if ($search) {
                $where[] = '(name LIKE ? OR code LIKE ? OR short_name LIKE ?)';
                $searchTerm = "%$search%";
                $params = array_merge($params, [$searchTerm, $searchTerm, $searchTerm]);
            }
            if ($sport) { $where[] = 'sport = ?'; $params[] = $sport; }
            if ($type) { $where[] = 'league_type = ?'; $params[] = $type; }
            if ($country) { $where[] = 'country = ?'; $params[] = $country; }
            if ($continent) { $where[] = 'continent = ?'; $params[] = $continent; }
            if ($tier !== '') { $where[] = 'tier = ?'; $params[] = (int)$tier; }
            if ($active !== '') { $where[] = 'is_active = ?'; $params[] = (int)$active; }

            $sql = 'SELECT * FROM sport_leagues WHERE ' . implode(' AND ', $where) . ' ORDER BY country, tier, name LIMIT ? OFFSET ?';
            $params[] = $limit;
            $params[] = $offset;

            $stmt = $db->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

            // Get total count for pagination
            $countSql = 'SELECT COUNT(*) FROM sport_leagues WHERE ' . implode(' AND ', $where);
            $countStmt = $db->prepare($countSql);
            $countStmt->execute(array_slice($params, 0, -2));
            $total = $countStmt->fetchColumn();

            respond(['success' => true, 'data' => $rows, 'total' => $total, 'limit' => $limit, 'offset' => $offset]);
        }
    }

    if ($method === 'POST') {
        $body = getJsonBody();
        $code = strtoupper(trim($body['code'] ?? ''));
        $name = trim($body['name'] ?? '');
        $shortName = trim($body['short_name'] ?? '');
        $sport = strtolower(trim($body['sport'] ?? 'football'));
        $leagueType = strtolower(trim($body['leagueType'] ?? $body['type'] ?? 'league'));
        $country = trim($body['country'] ?? '');
        $countryCode = strtoupper(trim($body['country_code'] ?? ''));
        $continent = trim($body['continent'] ?? '');
        $tier = isset($body['tier']) ? (int)$body['tier'] : 1;
        $season = trim($body['season'] ?? '');
        $logoUrl = trim($body['logo_url'] ?? '');
        $isActive = !empty($body['is_active']) ? 1 : 0;
        $isPublished = !empty($body['is_published']) ? 1 : 0;
        $now = CAST('Y-m-d H:i:s' AS DATE);

        if (!$code || !$name) {
            respond(['success' => false, 'error' => 'code and name required'], 400);
        }

        if (!empty($body['editId'])) {
            $stmt = $db->prepare('UPDATE sport_leagues SET code = ?, name = ?, short_name = ?, sport = ?, league_type = ?, country = ?, country_code = ?, continent = ?, tier = ?, season = ?, logo_url = ?, is_active = ?, is_published = ?, updated_at = ? WHERE id = ?');
            $stmt->execute([$code, $name, $shortName, $sport, $leagueType, $country, $countryCode, $continent, $tier, $season, $logoUrl, $isActive, $isPublished, $now, $body['editId']]);
            respond(['success' => true, 'id' => $body['editId'], 'message' => 'League updated']);
        } else {
            $id = uniqid('league_', true);
            $stmt = $db->prepare('INSERT INTO sport_leagues (id, code, name, short_name, sport, league_type, country, country_code, continent, tier, season, logo_url, is_active, is_published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $stmt->execute([$id, $code, $name, $shortName, $sport, $leagueType, $country, $countryCode, $continent, $tier, $season, $logoUrl, $isActive, $isPublished, $now, $now]);
            respond(['success' => true, 'id' => $id, 'message' => 'League created']);
        }
    }

    if ($method === 'PUT' || $method === 'PATCH') {
        if (!$leagueId) { respond(['success' => false, 'error' => 'League ID required'], 400); }
        $body = getJsonBody();
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $fields = [];
        $params = [];
        $allowed = ['code', 'name', 'short_name', 'sport', 'league_type', 'country', 'country_code', 'continent', 'tier', 'season', 'logo_url', 'is_active', 'is_published'];
        foreach ($allowed as $field) {
            if (isset($body[$field])) {
                $fields[] = "$field = ?";
                $params[] = in_array($field, ['code', 'country_code']) ? strtoupper($body[$field]) : $body[$field];
            }
        }

        if (empty($fields)) { respond(['success' => false, 'error' => 'No fields to update'], 400); }

        $fields[] = 'updated_at = ?';
        $params[] = $now;
        $params[] = $leagueId;

        $stmt = $db->prepare('UPDATE sport_leagues SET ' . implode(', ', $fields) . ' WHERE id = ?');
        $stmt->execute($params);

        respond(['success' => true, 'id' => $leagueId, 'message' => 'League updated']);
    }

    if ($method === 'DELETE') {
        $body = getJsonBody();
        if (!$leagueId) {
            $leagueId = $body['id'] ?? '';
        }
        if (!$leagueId) { respond(['success' => false, 'error' => 'League ID required'], 400); }
        $type = strtolower($body['type'] ?? 'league');
        $table = $type === 'tournament' ? 'sport_tournaments' : 'sport_leagues';
        $stmt = $db->prepare("DELETE FROM $table WHERE id = ?");
        $stmt->execute([$leagueId]);
        respond(['success' => true, 'deleted' => $stmt->rowCount()]);
    }

    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

// Get countries list for filter dropdown
if ($path === '/countries' || strpos($path, '/countries') !== false) {
    $user = requireAuth();

    if ($method === 'GET') {
        $stmt = $db->query("SELECT DISTINCT country, country_code, continent FROM sport_leagues WHERE country IS NOT NULL AND country != '' ORDER BY country");
        $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
        respond(['success' => true, 'data' => $rows]);
    }

    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

// Get clubs list with search and filters
if ($path === '/clubs' || strpos($path, '/clubs') !== false) {
    $user = requireAuth();

    // Extract club ID from path if present (e.g., /clubs/123)
    $clubId = null;
    if (preg_match('/^\/clubs\/([^\/]+)$/', $path, $matches)) {
        $clubId = $matches[1];
    }

    if ($method === 'GET') {
        if ($clubId) {
            // Get single club
            $stmt = $db->prepare('SELECT * FROM sport_clubs WHERE id = ?');
            $stmt->execute([$clubId]);
            $club = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($club) {
                respond(['success' => true, 'data' => $club]);
            } else {
                respond(['success' => false, 'error' => 'Club not found'], 404);
            }
        } else {
            // List clubs with search and filters
            $search = $_GET['search'] ?? '';
            $country = $_GET['country'] ?? '';
            $leagueCode = $_GET['league_code'] ?? '';
            $sport = $_GET['sport'] ?? 'football';
            $active = $_GET['active'] ?? '1';
            $limit = isset($_GET['limit']) ? (int)$_GET['limit'] : 100;
            $offset = isset($_GET['offset']) ? (int)$_GET['offset'] : 0;

            $where = ['1=1'];
            $params = [];

            if ($search) {
                $where[] = '(name LIKE ? OR code LIKE ? OR short_name LIKE ?)';
                $searchTerm = "%$search%";
                $params = array_merge($params, [$searchTerm, $searchTerm, $searchTerm]);
            }
            if ($sport) { $where[] = 'sport = ?'; $params[] = $sport; }
            if ($country) { $where[] = 'country = ?'; $params[] = $country; }
            if ($leagueCode) { $where[] = 'league_code = ?'; $params[] = strtoupper($leagueCode); }
            if ($active !== '') { $where[] = 'is_active = ?'; $params[] = (int)$active; }

            $sql = 'SELECT * FROM sport_clubs WHERE ' . implode(' AND ', $where) . ' ORDER BY name LIMIT ? OFFSET ?';
            $params[] = $limit;
            $params[] = $offset;

            $stmt = $db->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);

            // Get total count for pagination
            $countSql = 'SELECT COUNT(*) FROM sport_clubs WHERE ' . implode(' AND ', $where);
            $countStmt = $db->prepare($countSql);
            $countStmt->execute(array_slice($params, 0, -2));
            $total = $countStmt->fetchColumn();

            respond(['success' => true, 'data' => $rows, 'total' => $total, 'limit' => $limit, 'offset' => $offset]);
        }
    }

    if ($method === 'POST') {
        $body = getJsonBody();
        $code = strtoupper(trim($body['code'] ?? ''));
        $name = trim($body['name'] ?? '');
        $shortName = trim($body['short_name'] ?? '');
        $sport = strtolower(trim($body['sport'] ?? 'football'));
        $country = trim($body['country'] ?? '');
        $countryCode = strtoupper(trim($body['country_code'] ?? ''));
        $leagueCode = strtoupper(trim($body['league_code'] ?? ''));
        $city = trim($body['city'] ?? '');
        $founded = isset($body['founded']) ? (int)$body['founded'] : null;
        $stadium = trim($body['stadium'] ?? '');
        $stadiumCapacity = isset($body['stadium_capacity']) ? (int)$body['stadium_capacity'] : null;
        $logoUrl = trim($body['logo_url'] ?? '');
        $primaryColor = trim($body['primary_color'] ?? '#334155');
        $secondaryColor = trim($body['secondary_color'] ?? '#94a3b8');
        $kitType = trim($body['kit_type'] ?? 'solid');
        $isActive = !empty($body['is_active']) ? 1 : 0;
        $isNationalTeam = !empty($body['is_national_team']) ? 1 : 0;
        $now = CAST('Y-m-d H:i:s' AS DATE);

        if (!$code || !$name) {
            respond(['success' => false, 'error' => 'code and name required'], 400);
        }

        if (!empty($body['editId'])) {
            $stmt = $db->prepare('UPDATE sport_clubs SET code = ?, name = ?, short_name = ?, sport = ?, country = ?, country_code = ?, league_code = ?, city = ?, founded = ?, stadium = ?, stadium_capacity = ?, logo_url = ?, primary_color = ?, secondary_color = ?, kit_type = ?, is_active = ?, is_national_team = ?, updated_at = ? WHERE id = ?');
            $stmt->execute([$code, $name, $shortName, $sport, $country, $countryCode, $leagueCode, $city, $founded, $stadium, $stadiumCapacity, $logoUrl, $primaryColor, $secondaryColor, $kitType, $isActive, $isNationalTeam, $now, $body['editId']]);
            respond(['success' => true, 'id' => $body['editId'], 'message' => 'Club updated']);
        } else {
            $id = uniqid('club_', true);
            $stmt = $db->prepare('INSERT INTO sport_clubs (id, code, name, short_name, sport, country, country_code, league_code, city, founded, stadium, stadium_capacity, logo_url, primary_color, secondary_color, kit_type, is_active, is_national_team, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
            $stmt->execute([$id, $code, $name, $shortName, $sport, $country, $countryCode, $leagueCode, $city, $founded, $stadium, $stadiumCapacity, $logoUrl, $primaryColor, $secondaryColor, $kitType, $isActive, $isNationalTeam, $now, $now]);
            respond(['success' => true, 'id' => $id, 'message' => 'Club created']);
        }
    }

    if ($method === 'PUT' || $method === 'PATCH') {
        if (!$clubId) { respond(['success' => false, 'error' => 'Club ID required'], 400); }
        $body = getJsonBody();
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $fields = [];
        $params = [];
        $allowed = ['code', 'name', 'short_name', 'sport', 'country', 'country_code', 'league_code', 'city', 'founded', 'stadium', 'stadium_capacity', 'logo_url', 'primary_color', 'secondary_color', 'kit_type', 'is_active', 'is_national_team'];
        foreach ($allowed as $field) {
            if (isset($body[$field])) {
                $fields[] = "$field = ?";
                $params[] = in_array($field, ['code', 'country_code', 'league_code']) ? strtoupper($body[$field]) : $body[$field];
            }
        }

        if (empty($fields)) { respond(['success' => false, 'error' => 'No fields to update'], 400); }

        $fields[] = 'updated_at = ?';
        $params[] = $now;
        $params[] = $clubId;

        $stmt = $db->prepare('UPDATE sport_clubs SET ' . implode(', ', $fields) . ' WHERE id = ?');
        $stmt->execute($params);

        respond(['success' => true, 'id' => $clubId, 'message' => 'Club updated']);
    }

    if ($method === 'DELETE') {
        if (!$clubId) {
            $body = getJsonBody();
            $clubId = $body['id'] ?? '';
        }
        if (!$clubId) { respond(['success' => false, 'error' => 'Club ID required'], 400); }

        $stmt = $db->prepare('DELETE FROM sport_clubs WHERE id = ?');
        $stmt->execute([$clubId]);

        respond(['success' => true, 'deleted' => $stmt->rowCount()]);
    }

    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

if ($path === '/matches' || strpos($path, '/matches') !== false) {
    $user = requireAuth();

    // Extract match ID from path if present (e.g., /matches/123)
    $matchId = null;
    if (preg_match('/^\/matches\/([^\/]+)$/', $path, $matches)) {
        $matchId = $matches[1];
    }

    if ($method === 'GET') {
        if ($matchId) {
            // Get single match
            $stmt = $db->prepare('SELECT * FROM sport_matches WHERE id = ?');
            $stmt->execute([$matchId]);
            $match = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($match) {
                // Get odds for this match
                $stmtOdds = $db->prepare('SELECT * FROM sport_odds WHERE match_id = ?');
                $stmtOdds->execute([$matchId]);
                $match['odds'] = $stmtOdds->fetchAll(PDO::FETCH_ASSOC);
                respond(['success' => true, 'data' => $match]);
            } else {
                respond(['success' => false, 'error' => 'Match not found'], 404);
            }
        } else {
            // List matches with optional filters
            $sport = $_GET['sport'] ?? '';
            $league = $_GET['league'] ?? '';
            $status = $_GET['status'] ?? '';
            $published = $_GET['published'] ?? '';

            $where = ['1=1'];
            $params = [];

            if ($sport) { $where[] = 'sport = ?'; $params[] = $sport; }
            if ($league) { $where[] = 'league_code = ?'; $params[] = strtoupper($league); }
            if ($status) { $where[] = 'status = ?'; $params[] = $status; }
            if ($published !== '') { $where[] = 'is_published = ?'; $params[] = $published; }

            $sql = 'SELECT * FROM sport_matches WHERE ' . implode(' AND ', $where) . ' ORDER BY kickoff ASC';
            $stmt = $db->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
            respond(['success' => true, 'data' => $rows]);
        }
    }

    if ($method === 'POST') {
        $body = getJsonBody();
        $id = $body['id'] ?? uniqid('match_', true);
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $stmt = $db->prepare('INSERT INTO sport_matches (id, external_id, sport, league_code, league_name, home_team_code, home_team_name, away_team_code, away_team_name, kickoff, status, phase, home_score, away_score, is_published, published_at, metadata, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET external_id = EXCLUDED.external_id, sport = EXCLUDED.sport, league_code = EXCLUDED.league_code, league_name = EXCLUDED.league_name, home_team_code = EXCLUDED.home_team_code, home_team_name = EXCLUDED.home_team_name, away_team_code = EXCLUDED.away_team_code, away_team_name = EXCLUDED.away_team_name, kickoff = EXCLUDED.kickoff, status = EXCLUDED.status, phase = EXCLUDED.phase, home_score = EXCLUDED.home_score, away_score = EXCLUDED.away_score, is_published = EXCLUDED.is_published, published_at = EXCLUDED.published_at, metadata = EXCLUDED.metadata, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at');
        $stmt->execute([
            $id,
            $body['external_id'] ?? null,
            strtolower($body['sport'] ?? 'football'),
            strtoupper($body['league_code'] ?? ''),
            $body['league_name'] ?? '',
            strtoupper($body['home_team_code'] ?? ''),
            $body['home_team_name'] ?? '',
            strtoupper($body['away_team_code'] ?? ''),
            $body['away_team_name'] ?? '',
            $body['kickoff'] ?? null,
            $body['status'] ?? 'scheduled',
            $body['phase'] ?? 'pre',
            (int)($body['home_score'] ?? 0),
            (int)($body['away_score'] ?? 0),
            !empty($body['is_published']) ? 1 : 0,
            $body['published_at'] ?? null,
            $body['metadata'] ?? null,
            $now,
            $now
        ]);

        respond(['success' => true, 'id' => $id, 'message' => 'Match saved']);
    }

    if ($method === 'PUT' || $method === 'PATCH') {
        if (!$matchId) { respond(['success' => false, 'error' => 'Match ID required'], 400); }
        $body = getJsonBody();
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $fields = [];
        $params = [];
        $allowed = ['external_id', 'sport', 'league_code', 'league_name', 'home_team_code', 'home_team_name', 'away_team_code', 'away_team_name', 'kickoff', 'status', 'phase', 'home_score', 'away_score', 'is_published', 'published_at', 'metadata'];
        foreach ($allowed as $field) {
            if (isset($body[$field])) {
                $fields[] = "$field = ?";
                $params[] = $field === 'sport' || $field === 'league_code' || $field === 'home_team_code' || $field === 'away_team_code'
                    ? strtoupper($body[$field])
                    : $body[$field];
            }
        }
        if (isset($body['is_published'])) $params[] = !empty($body['is_published']) ? 1 : 0;

        if (empty($fields)) { respond(['success' => false, 'error' => 'No fields to update'], 400); }

        $fields[] = 'updated_at = ?';
        $params[] = $now;
        $params[] = $matchId;

        $stmt = $db->prepare('UPDATE sport_matches SET ' . implode(', ', $fields) . ' WHERE id = ?');
        $stmt->execute($params);

        respond(['success' => true, 'id' => $matchId, 'message' => 'Match updated']);
    }

    if ($method === 'DELETE') {
        if (!$matchId) {
            $body = getJsonBody();
            $matchId = $body['id'] ?? '';
        }
        if (!$matchId) { respond(['success' => false, 'error' => 'Match ID required'], 400); }

        // Delete odds first
        $stmt = $db->prepare('DELETE FROM sport_odds WHERE match_id = ?');
        $stmt->execute([$matchId]);

        // Delete match
        $stmt = $db->prepare('DELETE FROM sport_matches WHERE id = ?');
        $stmt->execute([$matchId]);

        respond(['success' => true, 'deleted' => $stmt->rowCount()]);
    }

    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

if ($path === '/odds' || strpos($path, '/odds') !== false) {
    $user = requireAuth();

    // Extract odd ID from path if present (e.g., /odds/123)
    $oddId = null;
    if (preg_match('/^\/odds\/([^\/]+)$/', $path, $matches)) {
        $oddId = $matches[1];
    }

    if ($method === 'GET') {
        if ($oddId) {
            // Get single odd
            $stmt = $db->prepare('SELECT * FROM sport_odds WHERE id = ?');
            $stmt->execute([$oddId]);
            $odd = $stmt->fetch(PDO::FETCH_ASSOC);
            if ($odd) {
                respond(['success' => true, 'data' => $odd]);
            } else {
                respond(['success' => false, 'error' => 'Odd not found'], 404);
            }
        } else {
            // List odds with optional filters
            $matchId = $_GET['match_id'] ?? '';
            $marketKey = $_GET['market_key'] ?? '';

            $where = ['1=1'];
            $params = [];

            if ($matchId) { $where[] = 'match_id = ?'; $params[] = $matchId; }
            if ($marketKey) { $where[] = 'market_key = ?'; $params[] = $marketKey; }

            $sql = 'SELECT * FROM sport_odds WHERE ' . implode(' AND ', $where) . ' ORDER BY market_key, pick_key';
            $stmt = $db->prepare($sql);
            $stmt->execute($params);
            $rows = $stmt->fetchAll(PDO::FETCH_ASSOC);
            respond(['success' => true, 'data' => $rows]);
        }
    }

    if ($method === 'POST') {
        $body = getJsonBody();
        $id = $body['id'] ?? uniqid('odd_', true);
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $stmt = $db->prepare('INSERT INTO sport_odds (id, match_id, market_key, pick_key, pick_label, odds_value, is_active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO UPDATE SET match_id = EXCLUDED.match_id, market_key = EXCLUDED.market_key, pick_key = EXCLUDED.pick_key, pick_label = EXCLUDED.pick_label, odds_value = EXCLUDED.odds_value, is_active = EXCLUDED.is_active, created_at = EXCLUDED.created_at, updated_at = EXCLUDED.updated_at');
        $stmt->execute([
            $id,
            $body['match_id'],
            $body['market_key'],
            $body['pick_key'],
            $body['pick_label'],
            (float)($body['odds_value'] ?? 2.0),
            !empty($body['is_active']) ? 1 : 0,
            $now,
            $now
        ]);

        respond(['success' => true, 'id' => $id, 'message' => 'Odd saved']);
    }

    if ($method === 'PUT' || $method === 'PATCH') {
        if (!$oddId) { respond(['success' => false, 'error' => 'Odd ID required'], 400); }
        $body = getJsonBody();
        $now = CAST('Y-m-d H:i:s' AS DATE);

        $fields = [];
        $params = [];
        $allowed = ['match_id', 'market_key', 'pick_key', 'pick_label', 'odds_value', 'is_active'];
        foreach ($allowed as $field) {
            if (isset($body[$field])) {
                $fields[] = "$field = ?";
                $params[] = $body[$field];
            }
        }
        if (isset($body['is_active'])) $params[] = !empty($body['is_active']) ? 1 : 0;

        if (empty($fields)) { respond(['success' => false, 'error' => 'No fields to update'], 400); }

        $fields[] = 'updated_at = ?';
        $params[] = $now;
        $params[] = $oddId;

        $stmt = $db->prepare('UPDATE sport_odds SET ' . implode(', ', $fields) . ' WHERE id = ?');
        $stmt->execute($params);

        respond(['success' => true, 'id' => $oddId, 'message' => 'Odd updated']);
    }

    if ($method === 'DELETE') {
        if (!$oddId) {
            $body = getJsonBody();
            $oddId = $body['id'] ?? '';
        }
        if (!$oddId) { respond(['success' => false, 'error' => 'Odd ID required'], 400); }

        $stmt = $db->prepare('DELETE FROM sport_odds WHERE id = ?');
        $stmt->execute([$oddId]);

        respond(['success' => true, 'deleted' => $stmt->rowCount()]);
    }

    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

if ($path === '/init-tables' || strpos($path, '/init-tables') !== false) {
    requireAuth();

    $sql = file_get_contents(__DIR__ . '/sport-own-manage-tables.sql');
    if ($sql === false) {
        respond(['success' => false, 'error' => 'SQL file not found'], 500);
    }

    try {
        $db->exec($sql);
        respond(['success' => true, 'message' => 'Tables initialized']);
    } catch (Exception $e) {
        respond(['success' => false, 'error' => $e->getMessage()], 500);
    }
}

respond(['success' => false, 'error' => 'Not found'], 404);
