<?php
require_once __DIR__ . '/../database/db.php';

header('Content-Type: application/json');
$db = Database::getInstance()->getConnection();

function respond($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data);
    exit;
}

function getAuthUser() {
    $token = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['HTTP_X_AUTH_TOKEN'] ?? '');
    if (!$token && isset($_COOKIE['auth_token'])) $token = $_COOKIE['auth_token'];
    if (!$token) return null;
    $stmt = $GLOBALS['db']->prepare('SELECT u.* FROM auth_tokens t JOIN users u ON u.id = t.user_id WHERE t.token = ? AND t.expires_at > CURRENT_TIMESTAMP');
    $stmt->execute([$token]);
    $user = $stmt->fetch(PDO::FETCH_ASSOC);
    return $user ?: null;
}

$user = getAuthUser();
if (!$user) respond(['success' => false, 'error' => 'Unauthorized'], 401);

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    respond(['success' => false, 'error' => 'Method not allowed'], 405);
}

$sql = file_get_contents(__DIR__ . '/sport-own-manage-tables.sql');
try { $db->exec($sql); } catch (Exception $e) {}

$now = CAST('Y-m-d H:i:s' AS DATE);
$leagueStmt = $db->prepare('INSERT INTO sport_leagues (id, code, name, short_name, sport, league_type, country, country_code, continent, tier, season, logo_url, is_active, is_published, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?) ON CONFLICT DO NOTHING');
$clubStmt = $db->prepare('INSERT INTO sport_clubs (id, code, name, short_name, sport, country, country_code, league_code, city, founded, stadium, stadium_capacity, logo_url, primary_color, secondary_color, kit_type, is_active, is_national_team, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?) ON CONFLICT DO NOTHING');

$leagueCount = 0;
$clubCount = 0;

function seedLeague($data, $leagueStmt, $now) {
    $leagueStmt->execute([
        'league_' . $data['code'], $data['code'], $data['name'], $data['short'] ?? '',
        'football', 'league', $data['country'], $data['cc'], $data['cont'], $data['tier'] ?? 1,
        '2025/26', $data['logo'] ?? '', $now, $now
    ]);
}

function seedClub($data, $clubStmt, $now) {
    $clubStmt->execute([
        'club_' . $data['code'], $data['code'], $data['name'], $data['short'] ?? '',
        'football', $data['country'], $data['cc'], $data['league'], $data['city'] ?? '',
        $data['founded'] ?? null, $data['stadium'] ?? '', $data['cap'] ?? null,
        $data['logo'] ?? '', $data['pc'] ?? '#334155', $data['sc'] ?? '#94a3b8', 'solid', $now, $now
    ]);
}

// ==================== ENGLAND - PREMIER LEAGUE ====================
seedLeague(['code'=>'EPL','name'=>'Premier League','short'=>'Premier League','country'=>'England','cc'=>'ENG','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;
$epl = [
    ['ARS','Arsenal','Arsenal','London',1886,'Emirates Stadium',60704],
    ['AVL','Aston Villa','Villa','Birmingham',1874,'Villa Park',42785],
    ['BOU','Bournemouth','Bournemouth','Bournemouth',1899,'Vitality Stadium',11307],
    ['BRE','Brentford','Brentford','London',1889,'Gtech Community Stadium',17250],
    ['BHA','Brighton','Brighton','Brighton',1901,'Amex Stadium',31800],
    ['BUR','Burnley','Burnley','Burnley',1882,'Turf Moor',21944],
    ['CHE','Chelsea','Chelsea','London',1905,'Stamford Bridge',40343],
    ['CRY','Crystal Palace','Palace','London',1905,'Selhurst Park',25486],
    ['EVE','Everton','Everton','Liverpool',1878,'Goodison Park',39414],
    ['FUL','Fulham','Fulham','London',1879,'Craven Cottage',29500],
    ['LEE','Leeds United','Leeds','Leeds',1919,'Elland Road',37608],
    ['LIV','Liverpool','Liverpool','Liverpool',1892,'Anfield',61276],
    ['MCI','Manchester City','Man City','Manchester',1880,'Etihad Stadium',53400],
    ['MUN','Manchester United','Man Utd','Manchester',1878,'Old Trafford',74310],
    ['NEW','Newcastle United','Newcastle','Newcastle',1892,'St James Park',52305],
    ['NFO','Nottingham Forest','Forest','Nottingham',1865,'City Ground',30404],
    ['SUN','Sunderland','Sunderland','Sunderland',1879,'Stadium of Light',49000],
    ['TOT','Tottenham Hotspur','Tottenham','London',1882,'Tottenham Hotspur Stadium',62850],
    ['WHU','West Ham United','West Ham','London',1895,'London Stadium',62500],
    ['WOL','Wolverhampton','Wolves','Wolverhampton',1877,'Molineux',31750],
];
foreach ($epl as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'England','cc'=>'ENG','league'=>'EPL'], $clubStmt, $now); $clubCount++; }

// ==================== SPAIN - LA LIGA ====================
seedLeague(['code'=>'LALIGA','name'=>'La Liga','short'=>'La Liga','country'=>'Spain','cc'=>'ESP','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;
$laliga = [
    ['ATH','Athletic Bilbao','Athletic','Bilbao',1898,'San Mames',53300],
    ['ATM','Atletico Madrid','Atletico','Madrid',1903,'Metropolitano',68456],
    ['BAR','Barcelona','Barca','Barcelona',1899,'Spotify Camp Nou',99354],
    ['BET','Real Betis','Betis','Seville',1907,'Benito Villamarin',60721],
    ['CEL','Celta Vigo','Celta','Vigo',1923,'Balaidos',29000],
    ['ELC','Elche','Elche','Elche',1923,'Martinez Valero',31388],
    ['RCD','Espanyol','Espanyol','Barcelona',1900,'RCDE Stadium',40000],
    ['GET','Getafe','Getafe','Getafe',1946,'Coliseum',17393],
    ['GIR','Girona','Girona','Girona',1930,'Montilivi',14624],
    ['LEV','Levante','Levante','Valencia',1909,'Ciutat de Valencia',26354],
    ['MLL','Mallorca','Mallorca','Palma',1916,'Son Moix',23142],
    ['OSA','Osasuna','Osasuna','Pamplona',1920,'El Sadar',23576],
    ['OVI','Real Oviedo','Oviedo','Oviedo',1926,'Carlos Tartiere',30500],
    ['RAY','Rayo Vallecano','Rayo','Madrid',1924,'Vallecas',14708],
    ['RMA','Real Madrid','Real','Madrid',1902,'Santiago Bernabeu',81044],
    ['RSO','Real Sociedad','Sociedad','San Sebastian',1909,'Anoeta',39500],
    ['SEV','Sevilla','Sevilla','Seville',1890,'Ramon Sanchez Pizjuan',43883],
    ['VAL','Valencia','Valencia','Valencia',1919,'Mestalla',49430],
    ['VIL','Villarreal','Villarreal','Villarreal',1923,'Estadio de la Ceramica',23500],
    ['ALA','Alaves','Alaves','Vitoria',1921,'Mendizorroza',19840],
];
foreach ($laliga as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'Spain','cc'=>'ESP','league'=>'LALIGA'], $clubStmt, $now); $clubCount++; }

// ==================== ITALY - SERIE A ====================
seedLeague(['code'=>'SERIEA','name'=>'Serie A','short'=>'Serie A','country'=>'Italy','cc'=>'ITA','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;
$seriea = [
    ['ATA','Atalanta','Atalanta','Bergamo',1907,'Gewiss Stadium',21300],
    ['BOL','Bologna','Bologna','Bologna',1909,'Renato Dall Ara',36462],
    ['CAG','Cagliari','Cagliari','Cagliari',1920,'Unipol Domus',16416],
    ['COM','Como','Como','Como',1907,'Giuseppe Sinigaglia',13602],
    ['CRE','Cremonese','Cremonese','Cremona',1903,'Giovanni Zini',16003],
    ['FIO','Fiorentina','Fiorentina','Florence',1926,'Artemio Franchi',43147],
    ['GEN','Genoa','Genoa','Genoa',1893,'Luigi Ferraris',33205],
    ['INT','Inter Milan','Inter','Milan',1908,'San Siro',75923],
    ['JUV','Juventus','Juventus','Turin',1897,'Allianz Stadium',41507],
    ['LAZ','Lazio','Lazio','Rome',1900,'Stadio Olimpico',70634],
    ['LEC','Lecce','Lecce','Lecce',1908,'Via del Mare',31533],
    ['MIL','AC Milan','Milan','Milan',1899,'San Siro',75923],
    ['NAP','Napoli','Napoli','Naples',1926,'Diego Armando Maradona',54726],
    ['PAR','Parma','Parma','Parma',1913,'Ennio Tardini',22352],
    ['PIS','Pisa','Pisa','Pisa',1909,'Arena Garibaldi',10000],
    ['ROM','Roma','Roma','Rome',1927,'Stadio Olimpico',70634],
    ['SAS','Sassuolo','Sassuolo','Sassuolo',1920,'Mapei Stadium',21584],
    ['TOR','Torino','Torino','Turin',1906,'Stadio Olimpico Grande Torino',28177],
    ['UDI','Udinese','Udinese','Udine',1896,'Bluenergy Stadium',25144],
    ['VER','Verona','Verona','Verona',1903,'Marcantonio Bentegodi',39211],
];
foreach ($seriea as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'Italy','cc'=>'ITA','league'=>'SERIEA'], $clubStmt, $now); $clubCount++; }

// ==================== GERMANY - BUNDESLIGA ====================
seedLeague(['code'=>'BUNDES','name'=>'Bundesliga','short'=>'Bundesliga','country'=>'Germany','cc'=>'GER','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;
$bundes = [
    ['AUG','FC Augsburg','Augsburg','Augsburg',1907,'WWK Arena',30660],
    ['UNB','Union Berlin','Union','Berlin',1966,'An der Alten Forsterei',22012],
    ['B04','Bayer Leverkusen','Leverkusen','Leverkusen',1904,'BayArena',30210],
    ['BMG','Borussia Monchengladbach','Gladbach','Monchengladbach',1900,'Borussia-Park',54057],
    ['BVB','Borussia Dortmund','Dortmund','Dortmund',1909,'Signal Iduna Park',81365],
    ['SGE','Eintracht Frankfurt','Frankfurt','Frankfurt',1899,'Deutsche Bank Park',51500],
    ['SCF','SC Freiburg','Freiburg','Freiburg',1904,'Europa-Park Stadion',34700],
    ['HSV','Hamburger SV','Hamburg','Hamburg',1887,'Volksparkstadion',57000],
    ['HDH','1. FC Heidenheim','Heidenheim','Heidenheim',1846,'Voith-Arena',15000],
    ['KOE','1. FC Koln','Koln','Cologne',1948,'RheinEnergieStadion',50000],
    ['RBL','RB Leipzig','Leipzig','Leipzig',2009,'Red Bull Arena',47069],
    ['M05','Mainz 05','Mainz','Mainz',1905,'Mewa Arena',33305],
    ['FCB','Bayern Munich','Bayern','Munich',1900,'Allianz Arena',75000],
    ['S04','Schalke 04','Schalke','Gelsenkirchen',1904,'Veltins-Arena',62271],
    ['VFB','VfB Stuttgart','Stuttgart','Stuttgart',1893,'MHPArena',60449],
    ['WOB','VfL Wolfsburg','Wolfsburg','Wolfsburg',1945,'Volkswagen Arena',30000],
    ['SVW','Werder Bremen','Bremen','Bremen',1899,'Weserstadion',42100],
    ['SGF','St Pauli','St Pauli','Hamburg',1910,'Millerntor-Stadion',29546],
];
foreach ($bundes as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'Germany','cc'=>'GER','league'=>'BUNDES'], $clubStmt, $now); $clubCount++; }

// ==================== FRANCE - LIGUE 1 ====================
seedLeague(['code'=>'LIGUE1','name'=>'Ligue 1','short'=>'Ligue 1','country'=>'France','cc'=>'FRA','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;
$ligue1 = [
    ['AJA','AC Ajaccio','Ajaccio','Ajaccio',1910,'Francois Coty',10660],
    ['ANG49','Angers SCO','Angers','Angers',1919,'Stade Raymond Kopa',18752],
    ['Aux','AJ Auxerre','Auxerre','Auxerre',1905,'Stade l\'Abbe-Deschamps',18541],
    ['BRE29','Stade Brestois','Brest','Brest',1950,'Stade Francis-Le Ble',15931],
    ['Hav','Le Havre AC','Le Havre','Le Havre',1894,'Stade Oceane',25278],
    ['RCL','RC Lens','Lens','Lens',1906,'Stade Bollaert-Delelis',38223],
    ['LIL','Lille OSC','Lille','Lille',1944,'Stade Pierre-Mauroy',50186],
    ['LOR','FC Lorient','Lorient','Lorient',1926,'Stade du Moustoir',18110],
    ['OL','Olympique Lyonnais','Lyon','Lyon',1950,'Groupama Stadium',59186],
    ['OM','Olympique Marseille','Marseille','Marseille',1899,'Stade Velodrome',67394],
    ['MET','FC Metz','Metz','Metz',1932,'Stade Saint-Symphorien',30000],
    ['ASM','AS Monaco','Monaco','Monaco',1924,'Stade Louis II',18523],
    ['NAN','FC Nantes','Nantes','Nantes',1943,'Stade de la Beaujoire',37473],
    ['OGCN','OGC Nice','Nice','Nice',1904,'Allianz Riviera',35624],
    ['PSG','Paris Saint-Germain','PSG','Paris',1970,'Parc des Princes',47929],
    ['SDR','Stade Rennais','Rennes','Rennes',1901,'Roazhon Park',29778],
    ['STR','RC Strasbourg','Strasbourg','Strasbourg',1906,'Stade de la Meinau',26109],
    ['TFC','Toulouse FC','Toulouse','Toulouse',1970,'Stadium de Toulouse',33150],
];
foreach ($ligue1 as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'France','cc'=>'FRA','league'=>'LIGUE1'], $clubStmt, $now); $clubCount++; }

// ==================== ETHIOPIA - ETHIOPIAN PREMIER LEAGUE ====================
seedLeague(['code'=>'ETHPL','name'=>'Ethiopian Premier League','short'=>'Ethiopian PL','country'=>'Ethiopia','cc'=>'ETH','cont'=>'Africa','tier'=>1], $leagueStmt, $now); $leagueCount++;
$eth = [
    ['SGC','Saint George SC','Saint George','Addis Ababa',1935,'Addis Ababa Stadium',35000],
    ['EIC','Ethiopian Insurance','Insurance','Addis Ababa',1968,'Addis Ababa Stadium',35000],
    ['BUN','Bunna Bunekanu','Bunna','Addis Ababa',1978,'Addis Ababa Stadium',35000],
    ['DED','Dedebit FC','Dedebit','Addis Ababa',1977,'Addis Ababa Stadium',35000],
    ['ETC','Ethiopian Coffee','Ethiopian Coffee','Addis Ababa',1976,'Addis Ababa Stadium',35000],
    ['MEC','Mekelakeya','Mekelakeya','Addis Ababa',1972,'Addis Ababa Stadium',35000],
    ['FAS','Fasil Kenema','Fasil','Bahir Dar',1968,'Bahir Dar Stadium',60000],
    ['HAW','Hawassa City','Hawassa','Hawassa',1978,'Hawassa Stadium',60000],
    ['WOL','Wolkite City','Wolkite','Wolkite',2008,'Wolkite Stadium',15000],
    ['DIR','Dire Dawa City','Dire Dawa','Dire Dawa',1982,'Dire Dawa Stadium',18000],
    ['ADD','Adama City','Adama','Adama',1991,'Adama Stadium',12000],
    ['ARB','Arba Minch City','Arba Minch','Arba Minch',2008,'Arba Minch Stadium',15000],
    ['SID','Sidama Coffee','Sidama','Awassa',1998,'Awassa Stadium',15000],
    ['BAH','Bahir Dar Kenema','Bahir Dar','Bahir Dar',1972,'Bahir Dar Stadium',60000],
    ['SEB','Sebeta City','Sebeta','Sebeta',2008,'Sebeta Stadium',5000],
    ['JIW','Jimma Aba Jifar','Jimma','Jimma',2008,'Jimma Stadium',15000],
];
foreach ($eth as $c) { seedClub(['code'=>$c[0],'name'=>$c[1],'short'=>$c[2],'city'=>$c[3],'founded'=>$c[4],'stadium'=>$c[5],'cap'=>$c[6],'country'=>'Ethiopia','cc'=>'ETH','league'=>'ETHPL'], $clubStmt, $now); $clubCount++; }

// ==================== CAF CHAMPIONS LEAGUE (Tournament) ====================
seedLeague(['code'=>'CAFCL','name'=>'CAF Champions League','short'=>'CAF CL','country'=>'Africa','cc'=>'CAF','cont'=>'Africa','tier'=>1], $leagueStmt, $now); $leagueCount++;

// ==================== UEFA CHAMPIONS LEAGUE (Tournament) ====================
seedLeague(['code'=>'UCL','name'=>'UEFA Champions League','short'=>'UCL','country'=>'Europe','cc'=>'UEFA','cont'=>'Europe','tier'=>1], $leagueStmt, $now); $leagueCount++;

// ==================== FIFA WORLD CUP (Tournament) ====================
seedLeague(['code'=>'FIFAWC','name'=>'FIFA World Cup','short'=>'World Cup','country'=>'World','cc'=>'FIFA','cont'=>'World','tier'=>1], $leagueStmt, $now); $leagueCount++;

// National Teams for World Cup
$nationalTeams = [
    ['ETH','Ethiopia','Ethiopia','Addis Ababa','ETH'],
    ['ALG','Algeria','Algeria','Algiers','ALG'],
    ['ANG','Angola','Angola','Luanda','ANG'],
    ['BEN','Benin','Benin','Porto-Novo','BEN'],
    ['BFA','Burkina Faso','Burkina Faso','Ouagadougou','BFA'],
    ['CMR','Cameroon','Cameroon','Yaounde','CMR'],
    ['CIV','Cote d\'Ivoire','Cote d\'Ivoire','Abidjan','CIV'],
    ['EGY','Egypt','Egypt','Cairo','EGY'],
    ['GHA','Ghana','Ghana','Accra','GHA'],
    ['GUI','Guinea','Guinea','Conakry','GUI'],
    ['KEN','Kenya','Kenya','Nairobi','KEN'],
    ['MAR','Morocco','Morocco','Rabat','MAR'],
    ['NGA','Nigeria','Nigeria','Abuja','NGA'],
    ['SEN','Senegal','Senegal','Dakar','SEN'],
    ['RSA','South Africa','South Africa','Pretoria','RSA'],
    ['TAN','Tanzania','Tanzania','Dar es Salaam','TAN'],
    ['TUN','Tunisia','Tunisia','Tunis','TUN'],
    ['UGA','Uganda','Uganda','Kampala','UGA'],
    ['ZAM','Zambia','Zambia','Lusaka','ZAM'],
    ['ZIM','Zimbabwe','Zimbabwe','Harare','ZIM'],
    ['BRA','Brazil','Brazil','Brasilia','BRA'],
    ['ARG','Argentina','Argentina','Buenos Aires','ARG'],
    ['FRA','France','France','Paris','FRA'],
    ['ENG','England','England','London','ENG'],
    ['ESP','Spain','Spain','Madrid','ESP'],
    ['GER','Germany','Germany','Berlin','GER'],
    ['ITA','Italy','Italy','Rome','ITA'],
    ['POR','Portugal','Portugal','Lisbon','POR'],
    ['NED','Netherlands','Netherlands','Amsterdam','NED'],
    ['BEL','Belgium','Belgium','Brussels','BEL'],
    ['USA','United States','United States','Washington','USA'],
    ['MEX','Mexico','Mexico','Mexico City','MEX'],
    ['JPN','Japan','Japan','Tokyo','JPN'],
    ['KOR','South Korea','South Korea','Seoul','KOR'],
    ['AUS','Australia','Australia','Canberra','AUS'],
    ['KSA','Saudi Arabia','Saudi Arabia','Riyadh','KSA'],
    ['QAT','Qatar','Qatar','Doha','QAT'],
    ['UAE','United Arab Emirates','UAE','Abu Dhabi','UAE'],
];
foreach ($nationalTeams as $t) {
    $clubStmt->execute([
        'club_' . $t[0], $t[0], $t[1] . ' National Team', $t[1],
        'football', $t[1], $t[4], 'FIFAWC', $t[3], 1920, 'National Stadium', 60000,
        '', '#1e40af', '#fbbf24', 'solid', 1, 1, $now, $now
    ]);
    $clubCount++;
}

// ==================== MORE EUROPEAN LEAGUES ====================
$moreLeagues = [
    ['POR1','Primeira Liga','Portugal','POR','Europe',1],
    ['ERED','Eredivisie','Netherlands','NED','Europe',1],
    ['BEL1','Belgian Pro League','Belgium','BEL','Europe',1],
    ['SCO1','Scottish Premiership','Scotland','SCO','Europe',1],
    ['TUR1','Super Lig','Turkey','TUR','Europe',1],
    ['RUS1','Russian Premier League','Russia','RUS','Europe',1],
    ['GRE1','Super League Greece','Greece','GRE','Europe',1],
    ['SUI1','Swiss Super League','Switzerland','SUI','Europe',1],
    ['AUT1','Austrian Bundesliga','Austria','AUT','Europe',1],
    ['DEN1','Danish Superliga','Denmark','DEN','Europe',1],
    ['NOR1','Eliteserien','Norway','NOR','Europe',1],
    ['SWE1','Allsvenskan','Sweden','SWE','Europe',1],
    ['CRO1','Croatian First League','Croatia','CRO','Europe',1],
    ['SRB1','Serbian SuperLiga','Serbia','SRB','Europe',1],
    ['POL1','Ekstraklasa','Poland','POL','Europe',1],
    ['CZE1','Czech First League','Czech Republic','CZE','Europe',1],
    ['UKR1','Ukrainian Premier League','Ukraine','UKR','Europe',1],
];
foreach ($moreLeagues as $l) {
    seedLeague(['code'=>$l[0],'name'=>$l[1],'short'=>$l[1],'country'=>$l[2],'cc'=>$l[3],'cont'=>$l[4],'tier'=>$l[5]], $leagueStmt, $now);
    $leagueCount++;
}

// ==================== SOUTH AMERICAN LEAGUES ====================
$saLeagues = [
    ['BRA1','Brasileirao','Brazil','BRA','South America',1],
    ['ARG1','Primera Division','Argentina','ARG','South America',1],
    ['COL1','Categoria Primera A','Colombia','COL','South America',1],
    ['CHI1','Primera Division','Chile','CHI','South America',1],
    ['URU1','Primera Division','Uruguay','URU','South America',1],
    ['PER1','Liga 1','Peru','PER','South America',1],
    ['ECU1','Serie A','Ecuador','ECU','South America',1],
    ['VEN1','Primera Division','Venezuela','VEN','South America',1],
    ['PAR1','Primera Division','Paraguay','PAR','South America',1],
    ['BOL1','Primera Division','Bolivia','BOL','South America',1],
];
foreach ($saLeagues as $l) {
    seedLeague(['code'=>$l[0],'name'=>$l[1],'short'=>$l[1],'country'=>$l[2],'cc'=>$l[3],'cont'=>$l[4],'tier'=>$l[5]], $leagueStmt, $now);
    $leagueCount++;
}

// ==================== ASIAN LEAGUES ====================
$asianLeagues = [
    ['JPN1','J1 League','Japan','JPN','Asia',1],
    ['KOR1','K League 1','South Korea','KOR','Asia',1],
    ['CHN1','Chinese Super League','China','CHN','Asia',1],
    ['KSA1','Saudi Pro League','Saudi Arabia','KSA','Asia',1],
    ['UAE1','UAE Pro League','United Arab Emirates','UAE','Asia',1],
    ['QAT1','Qatar Stars League','Qatar','QAT','Asia',1],
    ['IRN1','Persian Gulf Pro League','Iran','IRN','Asia',1],
    ['IND1','Indian Super League','India','IND','Asia',1],
    ['THA1','Thai League 1','Thailand','THA','Asia',1],
    ['MAS1','Malaysia Super League','Malaysia','MAS','Asia',1],
    ['SGP1','Singapore Premier League','Singapore','SGP','Asia',1],
    ['AUS1','A-League','Australia','AUS','Oceania',1],
];
foreach ($asianLeagues as $l) {
    seedLeague(['code'=>$l[0],'name'=>$l[1],'short'=>$l[1],'country'=>$l[2],'cc'=>$l[3],'cont'=>$l[4],'tier'=>$l[5]], $leagueStmt, $now);
    $leagueCount++;
}

// ==================== AFRICAN LEAGUES ====================
$africanLeagues = [
    ['EGY1','Egyptian Premier League','Egypt','EGY','Africa',1],
    ['MAR1','Botola Pro','Morocco','MAR','Africa',1],
    ['TUN1','Ligue Professionnelle 1','Tunisia','TUN','Africa',1],
    ['ALG1','Ligue Professionnelle 1','Algeria','ALG','Africa',1],
    ['RSA1','Premier Soccer League','South Africa','RSA','Africa',1],
    ['NGA1','Nigeria Professional Football League','Nigeria','NGA','Africa',1],
    ['GHA1','Ghana Premier League','Ghana','GHA','Africa',1],
    ['CIV1','Ligue 1','Cote d\'Ivoire','CIV','Africa',1],
    ['SEN1','Senegal Premier League','Senegal','SEN','Africa',1],
    ['KEN1','Kenyan Premier League','Kenya','KEN','Africa',1],
    ['UGA1','Uganda Premier League','Uganda','UGA','Africa',1],
    ['TAN1','Tanzanian Premier League','Tanzania','TAN','Africa',1],
    ['CMR1','Elite One','Cameroon','CMR','Africa',1],
    ['COD1','Linafoot','DR Congo','COD','Africa',1],
    ['ANG1','Girabola','Angola','ANG','Africa',1],
    ['MOZ1','Mocambola','Mozambique','MOZ','Africa',1],
];
foreach ($africanLeagues as $l) {
    seedLeague(['code'=>$l[0],'name'=>$l[1],'short'=>$l[1],'country'=>$l[2],'cc'=>$l[3],'cont'=>$l[4],'tier'=>$l[5]], $leagueStmt, $now);
    $leagueCount++;
}

// ==================== NORTH/CENTRAL AMERICAN LEAGUES ====================
$nacLeagues = [
    ['MLS','Major League Soccer','United States','USA','North America',1],
    ['LIGAMX','Liga MX','Mexico','MEX','North America',1],
    ['CPL','Canadian Premier League','Canada','CAN','North America',1],
    ['CRC1','Primera Division','Costa Rica','CRC','North America',1],
    ['HON1','Liga Nacional','Honduras','HON','North America',1],
    ['GUA1','Liga Nacional','Guatemala','GUA','North America',1],
    ['PAN1','Liga Panamena','Panama','PAN','North America',1],
    ['JAM1','National Premier League','Jamaica','JAM','North America',1],
];
foreach ($nacLeagues as $l) {
    seedLeague(['code'=>$l[0],'name'=>$l[1],'short'=>$l[1],'country'=>$l[2],'cc'=>$l[3],'cont'=>$l[4],'tier'=>$l[5]], $leagueStmt, $now);
    $leagueCount++;
}

// ==================== INTERNATIONAL TOURNAMENTS ====================
$tournaments = [
    ['UCL','UEFA Champions League','Europe','UEFA'],
    ['UEL','UEFA Europa League','Europe','UEFA'],
    ['UECL','UEFA Conference League','Europe','UEFA'],
    ['CAFCL','CAF Champions League','Africa','CAF'],
    ['CAFCC','CAF Confederation Cup','Africa','CAF'],
    ['COPA','Copa Libertadores','South America','CONMEBOL'],
    ['COPB','Copa Sudamericana','South America','CONMEBOL'],
    ['AFC','AFC Champions League','Asia','AFC'],
    ['AFC2','AFC Cup','Asia','AFC'],
    ['CONC','CONCACAF Champions League','North America','CONCACAF'],
    ['FIFAWC','FIFA World Cup','World','FIFA'],
    ['EURO','UEFA European Championship','Europe','UEFA'],
    ['COPAAM','Copa America','South America','CONMEBOL'],
    ['AFCON','Africa Cup of Nations','Africa','CAF'],
    ['ASIAN','AFC Asian Cup','Asia','AFC'],
];
foreach ($tournaments as $t) {
    $leagueStmt->execute([
        'league_' . $t[0], $t[0], $t[1], $t[1], 'football', 'tournament',
        $t[2], $t[3], $t[2], 1, '2025/26', '', 1, 1, $now, $now
    ]);
    $leagueCount++;
}

respond([
    'success' => true,
    'message' => 'Database seeded successfully',
    'leagues' => $leagueCount,
    'clubs' => $clubCount,
    'total' => $leagueCount + $clubCount
]);
