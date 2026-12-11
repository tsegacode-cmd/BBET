// Virtual Football - client for the virtual match engine.
//
    // The score is simulated ONCE, when a round opens, and held in state. The odds
    // shown during betting are derived only from team ratings, never from that
    // committed score, so the animation reveals nothing the player could not already
    // infer. Betting locks at kickoff and payout is settled from the committed
    // score alone.
    //
    // NOTE: this settles against the player's real ETB wallet. Before taking live
    // money, move the committed score and the odds to a server endpoint the way
    // api/spinwin-vr-api.js and api/boom-mines-api.js do, so a client cannot forge a
    // result by editing this file.
    (function () {
        'use strict';

        var SOUND_KEY = 'vf_sound';
        var STAKE_KEY = 'vf_stake';

        var BET_SECONDS = 80;
        var LIVE_SECONDS = 15;
        var RESULT_SECONDS = 6;
        var MAX_BETS = 8;
        // Seven fixtures use fourteen of each league's fifteen clubs; the remaining
        // club has a bye, so a team cannot appear in two matches in one round.
        var ROUND_MATCHES = 7;

        var gameRTP = 95;
        var gameProfitMargin = 5;
        var gameWinAdjustment = 'medium';

        function loadGameRTPSettings() {
            fetch('/api/game-rtp/virtual-football')
                .then(res => res.json())
                .then(data => {
                    if (data.success && data.settings) {
                        gameRTP = data.settings.rtp || 95;
                        gameProfitMargin = 100 - gameRTP;
                        gameWinAdjustment = data.settings.win_adjustment || 'medium';
                        console.log(`⚽ Loaded Virtual Football RTP: ${gameRTP}%, Margin: ${gameProfitMargin}%, Adjustment: ${gameWinAdjustment}`);
                    }
                })
                .catch(err => console.warn('Could not load game RTP settings:', err));
        }

function getRTPMultiplier() {
            return gameRTP / 100;
        }

        function getWinAdjustmentMultiplier() {
            switch (gameWinAdjustment) {
                case 'very-easy': return 0.85;   // Lower margin = better odds for players
                case 'easy': return 0.92;
                case 'medium': return 1.0;       // Standard margin
                case 'hard': return 1.15;        // Higher margin = worse odds
                case 'very-hard': return 1.35;   // Much higher margin
                default: return 1.0;
            }
        }

        function getEffectiveMargin() {
            return MARGIN * getWinAdjustmentMultiplier();
        }

    // Ratings drive both the simulated score and the published odds, so a
    // stronger side is genuinely favoured rather than a coin flip. Each league
    // carries its own real clubs / national sides; rating is derived from the
    // code so a club always plays to the same strength across rounds.
    function hashCode(s) {
        var h = 0;
        for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return h;
    }

    // Each club is [code, name, primary, secondary, kit]. `primary`/`secondary` are the
    // club's real colours and `kit` is how the crest badge is painted from them, so
    // the shield, the club-list dot and the goal feed all show the same identity
    // without a separate palette to keep in step. Kits: solid (top/bottom split),
    // stripes, hoops, halves or sash. Any club missing colours falls back to a
    // neutral pair, so adding a league never breaks the page.
    var NEUTRAL = ['#334155', '#94a3b8', 'solid'];

    function makeClub(code, name, primary, secondary, kit) {
        var h = hashCode(code);
        return {
            code: code,
            name: name,
            rating: 70 + (h % 15),
            colors: [primary || NEUTRAL[0], secondary || NEUTRAL[1]],
            kit: kit || NEUTRAL[2]
        };
    }

    function clubs(list) {
        return list.map(function (c) { return makeClub(c[0], c[1], c[2], c[3], c[4]); });
    }

    var LEAGUES = [
        { code: 'EPL', name: 'English Premier League', pool: clubs([
            ['ARS','Arsenal','#EF0107','#FFFFFF','solid'],
            ['LIV','Liverpool','#C8102E','#F6EB61','solid'],
            ['MCI','Man City','#6CABDD','#1C2C5B','solid'],
            ['CHE','Chelsea','#034694','#FFFFFF','solid'],
            ['TOT','Tottenham','#132257','#FFFFFF','solid'],
            ['MUN','Man United','#DA291C','#FBE122','solid'],
            ['NEW','Newcastle','#241F20','#FFFFFF','stripes'],
            ['AVL','Aston Villa','#670E36','#95BFE5','halves'],
            ['BHA','Brighton','#0057B8','#FFFFFF','stripes'],
            ['WHU','West Ham','#7A263A','#1BB1E7','halves'],
            ['CRY','Crystal Palace','#1B458F','#C4122E','stripes'],
            ['FUL','Fulham','#FFFFFF','#000000','solid'],
            ['BRE','Brentford','#E30613','#FFFFFF','stripes'],
            ['NFO','Nottm Forest','#DD0000','#FFFFFF','solid'],
            ['EVE','Everton','#003399','#FFFFFF','solid']
        ])},
        { code: 'LLG', name: 'Spain LaLiga', pool: clubs([
            ['RMA','Real Madrid','#FFFFFF','#00529F','solid'],
            ['BAR','Barcelona','#A50044','#004D98','stripes'],
            ['ATM','Atletico','#CB3524','#FFFFFF','stripes'],
            ['ATH','Athletic','#EE2523','#FFFFFF','solid'],
            ['RSO','Real Sociedad','#0067B1','#FFFFFF','stripes'],
            ['BET','Betis','#00954C','#FFFFFF','stripes'],
            ['SEV','Sevilla','#F0F0F0','#D00027','solid'],
            ['VAL','Valencia','#F18E00','#FFFFFF','solid'],
            ['VIL','Villarreal','#FFE667','#005187','solid'],
            ['GIR','Girona','#D50032','#FFFFFF','stripes'],
            ['OSA','Osasuna','#D91A21','#0A346F','halves'],
            ['CEL','Celta Vigo','#8AC3EE','#FFFFFF','solid'],
            ['GET','Getafe','#005999','#FFFFFF','solid'],
            ['MLL','Mallorca','#E20613','#000000','solid'],
            ['ALA','Alaves','#0761AF','#FFFFFF','solid']
        ])},
        { code: 'ISA', name: 'Italian Serie A', pool: clubs([
            ['INT','Inter','#0068A8','#000000','stripes'],
            ['MIL','AC Milan','#FB090B','#000000','stripes'],
            ['JUV','Juventus','#000000','#FFFFFF','stripes'],
            ['NAP','Napoli','#12A0D7','#FFFFFF','solid'],
            ['ROM','Roma','#8E1F2F','#F0BC42','solid'],
            ['LAZ','Lazio','#87D8F7','#FFFFFF','solid'],
            ['ATA','Atalanta','#1D71B8','#000000','stripes'],
            ['FIO','Fiorentina','#592C82','#FFFFFF','solid'],
            ['BOL','Bologna','#9F1B32','#1A3F6E','halves'],
            ['TOR','Torino','#8B1E3F','#FFFFFF','solid'],
            ['UDI','Udinese','#000000','#FFFFFF','stripes'],
            ['GEN','Genoa','#B01E28','#004B85','halves'],
            ['COM','Como','#005BAC','#FFFFFF','stripes'],
            ['VER','Verona','#FFD500','#0B3B8C','halves'],
            ['EMP','Empoli','#1B4F9C','#FFFFFF','solid']
        ])},
        { code: 'UCL', name: 'Champions League', pool: clubs([
            ['RMA','Real Madrid','#FFFFFF','#00529F','solid'],
            ['BAR','Barcelona','#A50044','#004D98','stripes'],
            ['MCI','Man City','#6CABDD','#1C2C5B','solid'],
            ['BAY','Bayern','#DC052D','#0066B2','solid'],
            ['PAR','PSG','#004170','#DA291C','sash'],
            ['INT','Inter','#0068A8','#000000','stripes'],
            ['MIL','AC Milan','#FB090B','#000000','stripes'],
            ['JUV','Juventus','#000000','#FFFFFF','stripes'],
            ['BEN','Benfica','#E00000','#FFFFFF','solid'],
            ['POR','Porto','#0B4EA2','#FFFFFF','stripes'],
            ['DOR','Dortmund','#FDE100','#000000','solid'],
            ['LEV','Leverkusen','#E32221','#000000','solid'],
            ['CEL','Celtic','#018749','#FFFFFF','hoops'],
            ['OLY','Olympiacos','#D50032','#FFFFFF','solid'],
            ['GAL','Galatasaray','#A90432','#FBB300','halves']
        ])},
        { code: 'AFC', name: 'Africa Cup', pool: clubs([
            ['EGY','Egypt','#CE1126','#FFFFFF','hoops'],
            ['MAR','Morocco','#C1272D','#006233','solid'],
            ['SEN','Senegal','#00853F','#FDEF42','stripes'],
            ['NGA','Nigeria','#008751','#FFFFFF','halves'],
            ['ALG','Algeria','#006233','#FFFFFF','halves'],
            ['TUN','Tunisia','#E70013','#FFFFFF','solid'],
            ['GHA','Ghana','#CE1126','#FCD116','hoops'],
            ['CIV','Ivory Coast','#F77F00','#009E60','stripes'],
            ['CMR','Cameroon','#007A5E','#CE1126','halves'],
            ['KEN','Kenya','#BB0000','#006600','halves'],
            ['RSA','South Africa','#007A4D','#FFB612','solid'],
            ['ETH','Ethiopia','#078930','#FCDD09','stripes'],
            ['ANG','Angola','#CC092F','#000000','solid'],
            ['MLI','Mali','#14B53A','#FCD116','stripes'],
            ['COD','DR Congo','#007FFF','#F7D618','sash']
        ])},
        { code: 'WCD', name: 'World Cup', pool: clubs([
            ['ARG','Argentina','#75AADB','#FFFFFF','stripes'],
            ['BRA','Brazil','#009B3A','#FEDF00','halves'],
            ['FRA','France','#002395','#FFFFFF','halves'],
            ['ENG','England','#FFFFFF','#CE1124','solid'],
            ['ESP','Spain','#AA151B','#F1BF00','hoops'],
            ['GER','Germany','#000000','#DD0000','hoops'],
            ['POR','Portugal','#006600','#FF0000','halves'],
            ['NED','Netherlands','#AE1C28','#21468B','hoops'],
            ['BEL','Belgium','#000000','#FDDA24','stripes'],
            ['ITA','Italy','#0066CC','#FFFFFF','halves'],
            ['CRO','Croatia','#FF0000','#FFFFFF','hoops'],
            ['URU','Uruguay','#0038A8','#FFFFFF','hoops'],
            ['USA','USA','#002868','#BF0A30','stripes'],
            ['JPN','Japan','#BC002D','#FFFFFF','halves'],
            ['KOR','South Korea','#CD2E3A','#0047A0','sash']
        ])},
        // Ethiopian clubs: these use national-colour stand-ins until the real club
        // colours are supplied. Correct them here and every crest, dot and feed
        // row for that club follows.
        { code: 'EPH', name: 'Ethiopian Premier League', pool: clubs([
            ['ECO','Ethio Coffee','#1B7A3E','#F2C230','solid'],
            ['STG','St George','#C8102E','#FFFFFF','solid'],
            ['EIN','Ethio Insurance','#0B4EA2','#FFFFFF','solid'],
            ['FAS','Fasil Kenema','#F2C230','#1B7A3E','solid'],
            ['LEG','Legedadi','#1B7A3E','#FFFFFF','solid'],
            ['WOL','Wolaita Dicha','#F2C230','#1B7A3E','hoops'],
            ['HAD','Hossana','#0B4EA2','#F2C230','halves'],
            ['POL','Debub Police','#1B3A6B','#F2C230','solid'],
            ['ADM','Adama Kenema','#C8102E','#1B3A6B','halves'],
            ['ARB','Arba Minch','#1B7A3E','#F2C230','stripes'],
            ['GAM','Gambela','#0B4EA2','#1B7A3E','halves'],
            ['MEK','Mekelle','#7A1B3E','#F2C230','solid'],
            ['WLK','Wolkite','#1B3A6B','#FFFFFF','stripes'],
            ['DIR','Dire Dawa','#0B4EA2','#C8102E','halves'],
            ['ADD','Addis Ababa','#1B7A3E','#FFFFFF','solid']
        ])}
    ];

    // How many settled results to keep. Every match in a round starts its clock at
    // the same moment, so a whole round settles in one burst and the newest result
    // is unshifted to the front. A window smaller than one full round therefore
    // keeps only whichever leagues happen to settle last and starves the rest, and
    // because the shower and the results both filter per league, that showed up as
    // the first tabs always reading empty. One full round is the floor; two rounds
    // of headroom keeps every league populated while the list still scrolls.
    var HISTORY_MAX = LEAGUES.length * ROUND_MATCHES * 2;

    // Goals per match average a bit over two, so three per match covers a round of
    // shower. The feed spans rounds for the same reason the results do: a round is
    // only 41 seconds and goals arrive in the 15 second live window alone, so a feed
    // reset on every round left the panel empty for most of every round and a
    // per-league view had almost never anything to show.
    var FEED_MAX = LEAGUES.length * ROUND_MATCHES * 3;

    var MARKETS = [
        { key: 'winner',   title: 'MATCH_WINNER',      wide: false },
        { key: 'chance',   title: 'DOUBLE_CHANCE',     wide: false },
        { key: 'goals',    title: 'GOALS',             wide: true,  lines: [0.5,1.5,2.5,3.5,4.5,5.5,6.5,7.0] },
        { key: 'combo',    title: 'COMBO_DC_GOALS',    wide: true },
        { key: 'cards',    title: 'CARDS',             wide: true,  lines: [1.5,2.5,3.5,4.5,5.5] },
        { key: 'corners',  title: 'CORNERS',           wide: true,  lines: [5.5,6.5,7.5,8.5,9.5,10.5] },
        { key: 'handball', title: 'HANDBALL',          wide: true,  lines: [1.5,2.5,3.5] },
        { key: 'btts',     title: 'BOTH_SCORE',        wide: false },
        { key: 'score',    title: 'CORRECT_SCORE',    wide: true }
    ];

    var EVENT_TYPES = [
        { key: 'attack',  label: 'ATTACK',  icon: '⚔',  color: '#60a5fa', homeWeight: 1.0, awayWeight: 1.0 },
        { key: 'defense', label: 'DEFENSE', icon: '🛡',  color: '#a78bfa', homeWeight: 1.0, awayWeight: 1.0 },
        { key: 'kick',    label: 'KICK',    icon: '🥾', color: '#fbbf24', homeWeight: 0.8, awayWeight: 0.8 },
        { key: 'corner',  label: 'CORNER',  icon: '🚩', color: '#34d399', homeWeight: 0.6, awayWeight: 0.6 },
        { key: 'handball',label: 'HANDBALL',icon: '✋', color: '#f87171', homeWeight: 0.4, awayWeight: 0.4 },
        { key: 'yellow',  label: 'YELLOW CARD', icon: '🟨', color: '#fbbf24', homeWeight: 0.25, awayWeight: 0.25 },
        { key: 'red',     label: 'RED CARD', icon: '🟥', color: '#ef4444', homeWeight: 0.08, awayWeight: 0.08 }
    ];

    // Per-match auxiliary stats for the new markets. Drawn once at kickoff so
    // the odds stay fixed for the whole betting round.
    function generateStats(home, away) {
        var d = (home.rating - away.rating) / 100;
        var yellowHome = poisson(clamp(2.8 + d * 1.6, 0.5, 7));
        var yellowAway = poisson(clamp(2.8 - d * 1.6, 0.5, 7));
        var redHome = poisson(clamp(0.35 + d * 0.25, 0.05, 1.8));
        var redAway = poisson(clamp(0.35 - d * 0.25, 0.05, 1.8));
        var cornerHome = poisson(clamp(5.5 + d * 2.2, 2, 11));
        var cornerAway = poisson(clamp(5.5 - d * 2.2, 2, 11));
        var handballHome = poisson(clamp(2.2 + d * 1.1, 0.5, 6));
        var handballAway = poisson(clamp(2.2 - d * 1.1, 0.5, 6));
        return {
            yellowHome: yellowHome, yellowAway: yellowAway,
            redHome: redHome, redAway: redAway,
            cornerHome: cornerHome, cornerAway: cornerAway,
            handballHome: handballHome, handballAway: handballAway
        };
    }

    // Correct score lines up to 8-8, most likely first. No "ANY OTHER" cell: the
    // board is exhaustive, so sum(1/odd) = MARGIN across every listed line.
    var SCORE_GRID = [
        [1,0],[0,0],[0,1],[1,1],[2,0],[0,2],[2,1],[1,2],[2,2],[3,0],[0,3],[3,1],[1,3],
        [3,2],[2,3],[3,3],[4,0],[0,4],[4,1],[1,4],[4,2],[2,4],[5,0],[0,5],[5,1],[1,5],
        [5,2],[2,5],[6,0],[0,6],[6,1],[1,6],[6,2],[2,6],[7,0],[0,7],[7,1],[1,7],
        [7,2],[2,7],[8,0],[0,8],[8,1],[1,8],[8,2],[2,8],[8,3],[3,8],[4,3],[3,4]
    ];

    var MARGIN = 1.08;
    var MIN_ODDS = 1.01;
    var MAX_G = 6;
    var GRID = [];

    var state = {
        phase: 'bet',
        left: BET_SECONDS,
        total: BET_SECONDS,
        round: 0,
        market: 'winner',
        sel: null,
        // Selections staged from the odds board, waiting in the slip popup. Each
        // carries the match it came from, so one ticket can span matches.
        pending: [],
        bets: [],
        history: [],
        // Goal shower rows, newest last. Kept as data (not DOM) so switching the
        // league tab or the THIS LEAGUE / ALL switch can re-filter the whole feed
        // instead of only ever appending to whatever is already on screen.
        feed: [],
        // Both panels open on the tabbed league only; ALL widens them to every league.
        feedAll: false,
        resultsAll: false,
        sound: false,
        matches: [],
        selectedIdx: 0,
        league: LEAGUES[0],
        minute: 0,
        // Row whose market popup is open (-1 when none)
        marketIdx: -1,
        expandedMatchIdx: -1,
        expandedMarketFilter: 'ALL',
        // Result detail modal
        modalLeagueIdx: 0,
        modalCycleTimer: null,
        // Bet slip tabs
        slipTab: 'open', // 'open', 'won', 'lost', 'history', 'booked'
        // Settled bets from server
        settledBets: []
    };

    var el = {};
    var timer = null;
    var liveTimer = null;
    var toastTimer = null;
    var audioCtx = null;
    var modalCycleTimerRef = null;

    function $(id) { return document.getElementById(id); }

    function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }

    function money(n) {
        var v = Math.round(n * 100) / 100;
        return v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' ETB';
    }

    function moneyShort(n) {
        var v = Math.round(n * 100) / 100;
        var s = v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
        if (s.indexOf('.') === -1) s += '.00';
        else if (s.indexOf('.') === s.length - 2) s += '0';
        return s;
    }

    function fmtDate(ts) {
        var d = new Date(ts || Date.now());
        var mon = d.toLocaleString('en-US', { month: 'short' });
        var day = d.getDate();
        var hh = d.getHours();
        var mm = d.getMinutes();
        mm = mm < 10 ? '0' + mm : mm;
        return mon + ' ' + day + ' ' + hh + ':' + mm;
    }

    var sharedRound = null;
    var sharedRngSeed = 0;
    var sharedRoundBootFailed = false;
    var serverTimeOffset = 0;
    var lastSharedRoundPoll = 0;
    var sharedRoundPollPromise = null;

    function rand() {
        if (sharedRound) {
            sharedRngSeed = (1664525 * sharedRngSeed + 1013904223) >>> 0;
            return sharedRngSeed / 4294967296;
        }
        if (window.crypto && window.crypto.getRandomValues) {
            var a = new Uint32Array(1);
            window.crypto.getRandomValues(a);
            return a[0] / 4294967296;
        }
        return Math.random();
    }

    function randInt(lo, hi) { return lo + Math.floor(rand() * (hi - lo + 1)); }

    function shuffledClubs(pool) {
        var shuffled = pool.slice();
        for (var i = shuffled.length - 1; i > 0; i--) {
            var other = randInt(0, i);
            var club = shuffled[i];
            shuffled[i] = shuffled[other];
            shuffled[other] = club;
        }
        return shuffled;
    }

    function poisson(lambda) {
        var L = Math.exp(-lambda), k = 0, p = 1;
        do { k++; p *= rand(); } while (p > L);
        return k - 1;
    }

    function factorial(n) { var f = 1; for (var i = 2; i <= n; i++) f *= i; return f; }

    function goalRates(home, away) {
        var d = (home.rating - away.rating) / 100;
        return { h: clamp(1.45 + d * 0.95, 0.35, 3.10), a: clamp(1.12 - d * 0.95, 0.22, 2.70) };
    }

    function buildGrid(rates) {
        var ph = [], pa = [], h, a;
        for (h = 0; h <= MAX_G; h++) ph.push(Math.exp(-rates.h) * Math.pow(rates.h, h) / factorial(h));
        for (a = 0; a <= MAX_G; a++) pa.push(Math.exp(-rates.a) * Math.pow(rates.a, a) / factorial(a));
        GRID = [];
        for (h = 0; h <= MAX_G; h++) {
            GRID[h] = [];
            for (a = 0; a <= MAX_G; a++) GRID[h][a] = ph[h] * pa[a];
        }
    }

    function cell(h, a) { return h <= MAX_G && a <= MAX_G ? GRID[h][a] : 0; }

    function totalBetween(lo, hi) {
        var s = 0, h, a;
        for (h = 0; h <= MAX_G; h++) for (a = 0; a <= MAX_G; a++) if (h + a >= lo && h + a <= hi) s += cell(h, a);
        return s;
    }

    function price(p) { 
            var effectiveMargin = getEffectiveMargin();
            return Math.max(MIN_ODDS, Math.round((1 / (p * effectiveMargin)) * 100) / 100); 
        }

    // For markets that list every conceivable line (correct score up to 8-8),
    // most of the tail has probability 0 in the goal grid. Those cells must still
    // show a finite price rather than Infinity, so the board stays complete.
    function safePrice(p) { return p > 0 ? price(p) : 999.99; }

    function buckets() {
        var b = { home: 0, draw: 0, away: 0, homeOrDraw: 0, homeOrAway: 0, drawOrAway: 0, bttsYes: 0, bttsNo: 0 };
        var h, a, p;
        for (h = 0; h <= MAX_G; h++) {
            for (a = 0; a <= MAX_G; a++) {
                p = cell(h, a);
                if (h > a) b.home += p; else if (h === a) b.draw += p; else b.away += p;
                if (h >= a) b.homeOrDraw += p;
                if (h <= a) b.drawOrAway += p;
                if (h !== a) b.homeOrAway += p;
                if (h > 0 && a > 0) b.bttsYes += p; else b.bttsNo += p;
            }
        }
        return b;
    }

    // Prices for a given fixture. The grid is rebuilt from that match's own goal
    // rates, so the board shown for the selected match is the one the match
    // itself was scored from. `marketKey` defaults to the board the left panel is
    // on; the row's market popup passes its own match's market so a popup always
    // shows the market its own tab row has selected.
    function buildBoard(match, marketKey) {
        var m = match || currentMatch();
        buildGrid(m.rates);
        var b = buckets();
        var s = m.stats || {};
        switch (marketKey || state.market) {
            case 'chance':
                return [
                    { pick: '1X', label: m.home.code + ' / DRAW', odds: price(b.homeOrDraw) },
                    { pick: '12', label: m.home.code + ' / ' + m.away.code, odds: price(b.homeOrAway) },
                    { pick: 'X2', label: 'DRAW / ' + m.away.code, odds: price(b.drawOrAway) }
                ];
            case 'goals': {
                var def = MARKETS.filter(function(x){return x.key==='goals';})[0];
                var lines = def.lines || [0.5,1.5,2.5,3.5];
                var picks = [];
                lines.forEach(function(ln){
                    picks.push({ pick: 'U'+ln, label: 'UNDER '+ln, odds: price(totalBetween(0, Math.floor(ln))) });
                    picks.push({ pick: 'O'+ln, label: 'OVER '+ln, odds: price(totalBetween(Math.ceil(ln), 99)) });
                });
                return picks;
            }
            case 'combo': {
                var u25 = price(totalBetween(0,2)), o25 = price(totalBetween(3,99));
                return [
                    { pick: '1XU', label: '1X + U 2.5', odds: price(b.homeOrDraw * totalBetween(0,2)) },
                    { pick: '1XO', label: '1X + O 2.5', odds: price(b.homeOrDraw * totalBetween(3,99)) },
                    { pick: 'X2U', label: 'X2 + U 2.5', odds: price(b.drawOrAway * totalBetween(0,2)) },
                    { pick: 'X2O', label: 'X2 + O 2.5', odds: price(b.drawOrAway * totalBetween(3,99)) },
                    { pick: '12U', label: '12 + U 2.5', odds: price(b.homeOrAway * totalBetween(0,2)) },
                    { pick: '12O', label: '12 + O 2.5', odds: price(b.homeOrAway * totalBetween(3,99)) }
                ];
            }
            case 'cards': {
                var totalY = (s.yellowHome||0) + (s.yellowAway||0);
                var totalR = (s.redHome||0) + (s.redAway||0);
                var cardLines = [1.5,2.5,3.5,4.5,5.5];
                var cPicks = [];
                cardLines.forEach(function(ln){
                    cPicks.push({ pick: 'CU'+ln, label: 'CARDS U '+ln, odds: price(ln - totalY < 0.5 ? 0.05 : 1 - poissonCdf(totalY, ln)) });
                    cPicks.push({ pick: 'CO'+ln, label: 'CARDS O '+ln, odds: price(ln - totalY >= 0.5 ? 0.95 : poissonCdf(totalY, ln)) });
                });
                return cPicks.slice(0,8);
            }
            case 'corners': {
                var totalC = (s.cornerHome||0) + (s.cornerAway||0);
                var cornerLines = [5.5,6.5,7.5,8.5,9.5,10.5];
                var coPicks = [];
                cornerLines.forEach(function(ln){
                    coPicks.push({ pick: 'CnU'+ln, label: 'CNR U '+ln, odds: price(totalC < ln ? 0.8 : 0.2) });
                    coPicks.push({ pick: 'CnO'+ln, label: 'CNR O '+ln, odds: price(totalC >= ln ? 0.8 : 0.2) });
                });
                return coPicks.slice(0,8);
            }
            case 'handball': {
                var totalH = (s.handballHome||0) + (s.handballAway||0);
                var hbLines = [1.5,2.5,3.5];
                var hbPicks = [];
                hbLines.forEach(function(ln){
                    hbPicks.push({ pick: 'HU'+ln, label: 'HAND U '+ln, odds: price(totalH < ln ? 0.75 : 0.25) });
                    hbPicks.push({ pick: 'HO'+ln, label: 'HAND O '+ln, odds: price(totalH >= ln ? 0.75 : 0.25) });
                });
                return hbPicks;
            }
            case 'btts':
                return [
                    { pick: 'Y', label: 'YES  both score', odds: price(b.bttsYes) },
                    { pick: 'N', label: 'NO   one blank',  odds: price(b.bttsNo) }
                ];
            case 'score': {
                var listed = 0, i;
                for (i = 0; i < SCORE_GRID.length; i++) listed += cell(SCORE_GRID[i][0], SCORE_GRID[i][1]);
                var picks = SCORE_GRID.map(function (s) {
                    return { pick: s[0] + '-' + s[1], label: s[0] + ' - ' + s[1], odds: safePrice(cell(s[0], s[1])) };
                });
                return picks;
            }
            default:
                return [
                    { pick: '1', label: '1  ' + m.home.code, odds: price(b.home) },
                    { pick: 'X', label: 'X  DRAW', odds: price(b.draw) },
                    { pick: '2', label: '2  ' + m.away.code, odds: price(b.away) }
                ];
        }
    }

    // Simple Poisson CDF approximation for over/under odds on cards/corners.
    function poissonCdf(mean, threshold) {
        var sum = 0, k = 0;
        var L = Math.exp(-mean);
        var p = 1;
        while (k < threshold && p > 1e-9) { k++; p *= mean / k; sum += p; }
        return Math.min(0.95, Math.max(0.05, sum));
    }

    function goalMinute() {
        var minute = randInt(2, 90);
        return minute > 45 && rand() < 0.28 ? minute - randInt(1, 12) : minute;
    }

    // The shower row carries the league the goal came from, so all 15 matches in
    // the round stay distinguishable in one feed.
    function buildMatch(league, home, away) {
        var lg = league || state.league;
        var pool = lg.pool;
        if (!home || !away) {
            var i = randInt(0, pool.length - 1), j = randInt(0, pool.length - 1);
            while (j === i) j = randInt(0, pool.length - 1);
            home = pool[i];
            away = pool[j];
        }
        var rates = goalRates(home, away);
        var hg = poisson(rates.h), ag = poisson(rates.a), list = [], k;
        for (k = 0; k < hg; k++) list.push({ minute: goalMinute(), side: 0, type: 'goal' });
        for (k = 0; k < ag; k++) list.push({ minute: goalMinute(), side: 1, type: 'goal' });
        var events = generateEvents(home, away);
        list = list.concat(events);
        list.sort(function (a, b) { return a.minute - b.minute; });
        var stats = generateStats(home, away);
        return {
            id: randInt(1000, 9999),
            home: home,
            away: away,
            leagueCode: lg.code,
            leagueName: lg.name,
            rates: rates,
            hg: hg,
            ag: ag,
            events: list,
            stats: stats,
            shownH: 0,
            shownA: 0,
            minute: 0,
            left: BET_SECONDS,
            total: BET_SECONDS,
            phase: 'bet',
            market: 'winner',
            sel: null,
            bets: []
        };
    }

    // The in-game minute is kept as a float so the 90 minutes spread evenly over
    // the live window, but it is only ever shown as whole minutes.
    function minuteText(m) {
        return Math.floor((m && m.minute) || 0);
    }

    // Generate non-goal match events (attack, defense, corner, handball, cards)
    // distributed across 90 minutes, biased by team ratings.
    function generateEvents(home, away) {
        var list = [];
        var d = (home.rating - away.rating) / 100;
        var homeAtk = clamp(8 + d * 6, 4, 14);
        var awayAtk = clamp(8 - d * 6, 4, 14);
        var defChance = 6;
        var cornerChance = 5;
        var handballChance = 3;
        var yellowChance = 4;
        var redChance = 0.6;
        var kickChance = 10;
        for (var m = 1; m < 90; m++) {
            if (rand() < homeAtk / 90) list.push({ minute: m, side: 0, type: 'attack' });
            if (rand() < awayAtk / 90) list.push({ minute: m, side: 1, type: 'attack' });
            if (rand() < defChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'defense' });
            if (rand() < kickChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'kick' });
            if (rand() < cornerChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'corner' });
            if (rand() < handballChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'handball' });
            if (rand() < yellowChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'yellow' });
            if (rand() < redChance / 90) list.push({ minute: m, side: rand() < 0.5 ? 0 : 1, type: 'red' });
        }
        return list;
    }

    function currentMatch() { return state.matches[state.selectedIdx] || state.matches[0]; }

    // The shared round clock owns phase changes; local timers only refresh its
    // displayed remaining time.
    function setMatchPhase(m, phase, seconds) {
        m.phase = phase;
        m.total = seconds;
        m.left = seconds;
        if (m === currentMatch()) paintClock(m);
    }

    function kickOffMatch(m) {
        m.minute = 0;
        setMatchPhase(m, 'live', LIVE_SECONDS);
        if (m === currentMatch()) {
            setStatus('LIVE — ' + m.home.code + ' vs ' + m.away.code);
            renderMatch(m);
            renderOdds(true, m);
            whistle();
        }
    }

    function fullTimeMatch(m, quiet) {
        m.left = 0;
        while (m.events.length) onEvent(m.events.shift(), m, quiet);
        m.minute = 90;
        setMatchPhase(m, 'result', RESULT_SECONDS);
        if (m === currentMatch()) {
            el.minute.textContent = 'FT';
            setStatus('full time — settling');
            renderMatch(m);
        }
        settleMatch(m);
    }

    function settleMatch(m) {
        var lines = [], totalStake = 0, totalReturn = 0;
        var wonBets = [];
        m.bets.forEach(function (b) {
            var hit = won(b, m.hg, m.ag);
            var ret = hit ? b.stake * b.odds : 0;
            totalStake += b.stake;
            totalReturn += ret;
            lines.push({ bet: b, hit: hit, ret: ret });
            if (hit) wonBets.push({ bet: b, ret: ret, match: m });
        });
        // One row per match, not per round: a round settles 15 matches, so keying on
        // the match id keeps a re-render from stacking the same result repeatedly.
        state.history = state.history.filter(function (h) { return h.id !== m.id; });
        state.history.unshift({
            id: m.id,
            round: state.round,
            home: m.home,
            away: m.away,
            hg: m.hg,
            ag: m.ag,
            league: m.leagueCode,
            stats: m.stats || {}
        });
        state.history = state.history.slice(0, HISTORY_MAX);
        
        // Update settled bets for bet slip tabs (won/lost)
        m.bets.forEach(function (b) {
            var hit = won(b, m.hg, m.ag);
            var ret = hit ? b.stake * b.odds : 0;
            state.settledBets.push({
                id: b.id,
                slipId: b.slipId,
                label: b.label,
                odds: b.odds,
                stake: b.stake,
                status: hit ? 'won' : 'lost',
                matchId: m.id,
                homeCode: m.home.code,
                awayCode: m.away.code,
                leagueCode: m.leagueCode,
                hg: m.hg,
                ag: m.ag,
                ret: ret,
                createdAt: Date.now()
            });
        });
        var settledMatch = Object.assign({}, m, { bets: m.bets.slice() });
        m.bets = [];
        renderHistory();
        renderSlipPop();
        saveGameState(true);
        
        // Credit winnings to wallet for won bets
        if (wonBets.length > 0) {
            var totalWinnings = wonBets.reduce(function (sum, w) { return sum + w.ret; }, 0);
            creditWinningsToWallet(totalWinnings);
            // Show celebration popup for the first won bet (or all)
            showWinCelebration(wonBets);
        }
        
        // Sync settled bets to server
        settleBetsOnServer(settledMatch);
    }

    // Save bets to server API
    function saveBetsToServer(bets) {
        var user = currentUser();
        if (!user.id) return;
        var payload = {
            userId: user.id,
            bets: bets,
            timestamp: Date.now()
        };
        return fetch('/api/virtual-football/bets', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        }).then(function (response) {
            return response.json().then(function (data) {
                if (!response.ok || !data || data.success !== true) {
                    throw new Error(data && data.message ? data.message : 'Server rejected the bet');
                }
                return loadBookedBets();
            });
        }).catch(function (err) {
            console.warn('Failed to save bets to server:', err);
            toast('Bet was placed, but could not be saved to your account. Please contact support.', true);
            return false;
        });
    }

    var bookedBetsFromServer = [];

    function loadBookedBets() {
        var user = currentUser();
        if (!user.id) return Promise.resolve([]);
        return fetch('/api/virtual-football/bets/open?userId=' + encodeURIComponent(user.id))
            .then(function (r) {
                return r.json().then(function (data) {
                    if (!r.ok || !data || data.success !== true) {
                        throw new Error(data && data.message ? data.message : 'Server rejected the request');
                    }
                    return data;
                });
            })
            .then(function (data) {
                bookedBetsFromServer = Array.isArray(data.bets) ? data.bets : [];
                renderSlipPop();
                return bookedBetsFromServer;
            })
            .catch(function (err) {
                console.warn('Failed to load booked bets:', err);
                toast('Could not load booked bets from your account.', true);
                return [];
            });
    }

    // Load settled bets from server API
    function loadSettledBets() {
        var user = currentUser();
        if (!user.id) return Promise.resolve([]);
        return fetch('/api/virtual-football/bets/settled?userId=' + encodeURIComponent(user.id))
            .then(function (r) {
                return r.json().then(function (data) {
                    if (!r.ok || !data || data.success !== true) {
                        throw new Error(data && data.message ? data.message : 'Server rejected the request');
                    }
                    return data;
                });
            })
            .then(function (data) {
                state.settledBets = (data.bets || []).map(function (b) {
                    return {
                        id: b.id,
                        label: b.label,
                        odds: b.odds,
                        stake: b.stake,
                        status: b.status,
                        matchId: b.matchId,
                        homeCode: b.homeCode || '-',
                        awayCode: b.awayCode || '-',
                        leagueCode: b.leagueCode || '-',
                        hg: b.hg,
                        ag: b.ag,
                        match: null,
                        createdAt: b.createdAt,
                        slipId: b.slipId
                    };
                });
                renderSlipPop();
                return state.settledBets;
            })
            .catch(function (err) {
                console.warn('Failed to load settled bets:', err);
                toast('Could not load bet history from your account.', true);
                return [];
            });
    }

    // Called when a match settles - move bets from pending to settled with result
    function settleBetsOnServer(match) {
        var user = currentUser();
        if (!user.id) return;
        var betsToSettle = match.bets.map(function (b) {
            var hit = won(b, match.hg, match.ag);
            return {
                betId: b.id,
                pick: b.pick,
                label: b.label,
                odds: b.odds,
                stake: b.stake,
                hit: hit,
                matchId: match.id,
                homeCode: match.home.code,
                awayCode: match.away.code,
                leagueCode: match.leagueCode,
                hg: match.hg,
                ag: match.ag
            };
        });
        if (!betsToSettle.length) return;
        fetch('/api/virtual-football/bets/settle', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: user.id, bets: betsToSettle })
        }).then(function (response) {
            return response.json().then(function (data) {
                if (!response.ok || !data || data.success !== true) {
                    throw new Error(data && data.message ? data.message : 'Server rejected the settlement');
                }
                return Promise.all([loadBookedBets(), loadSettledBets()]);
            });
        }).catch(function (err) {
            console.warn('Failed to settle bets on server:', err);
            toast('Could not update your settled bet records.', true);
        });
    }

    // ============================================================
    // SESSION CONTINUITY — keep the round, the clocks and the slip across a reload
    // ============================================================
    //
    // A reload restores the player's bets and preferences against the current
    // server-owned round. Signing out or switching account clears that user state.
    //
    // localStorage only ever holds a mirror of the last snapshot the server
    // accepted. It is a fallback for when the server cannot be reached, never the
    // source of truth: loading asks the server first and only falls back to the
    // mirror when that request fails.
    //
    // The shared-round endpoint owns fixture timing; a snapshot is account-scoped
    // so one player's bets can never be handed to the next player on the device.

    var STATE_KEY = 'vf_game_state';
    var STATE_API = '/api/virtual-football/state';
    // Must match STATE_VERSION in api/virtual-football-api.js. A snapshot stamped
    // with anything else is discarded rather than restored.
    var STATE_VERSION = 3;
    var STATE_SAVE_EVERY = 1500;
    var SHARED_ROUND_API = '/api/virtual-football/shared-round';

    function syncSharedRoundClock() {
        if (!sharedRound) return;
        var elapsedSeconds = Math.max(0, (Date.now() + serverTimeOffset - sharedRound.startedAt) / 1000);
        var phaseDuration = BET_SECONDS + LIVE_SECONDS + RESULT_SECONDS;
        var elapsedInRound = Math.min(elapsedSeconds, phaseDuration);
        var phaseElapsed = elapsedInRound % phaseDuration;
        if (elapsedSeconds >= phaseDuration) phaseElapsed = RESULT_SECONDS;
        var roundStartedElapsed = elapsedSeconds >= phaseDuration ? 0 : elapsedSeconds - phaseElapsed;
        var targetPhase = elapsedSeconds >= phaseDuration
            ? 'result'
            : (phaseElapsed < BET_SECONDS
            ? 'bet'
            : (phaseElapsed < BET_SECONDS + LIVE_SECONDS ? 'live' : 'result'));

        sharedRound.phase = targetPhase;
        sharedRound.phaseElapsed = phaseElapsed - (targetPhase === 'live'
            ? BET_SECONDS
            : (targetPhase === 'result' ? BET_SECONDS + LIVE_SECONDS : 0));
        sharedRound.roundStartedAt = sharedRound.startedAt + roundStartedElapsed * 1000;
    }

    function requestSharedRound() {
        return fetch(SHARED_ROUND_API)
            .then(function (response) {
                if (!response.ok) throw new Error('shared round request failed (' + response.status + ')');
                return response.json();
            })
            .then(function (data) {
                if (!data || !data.success || !Number.isInteger(data.round) ||
                    !Number.isFinite(Number(data.seed)) ||
                    !Number.isFinite(Number(data.startedAt)) ||
                    !Number.isFinite(Number(data.serverNow)) ||
                    Number(data.duration) !== (BET_SECONDS + LIVE_SECONDS + RESULT_SECONDS) * 1000) {
                    throw new Error('shared round response is invalid');
                }
                return data;
            });
    }

    function acceptSharedRound(data) {
        serverTimeOffset = Number(data.serverNow) - Date.now();
        sharedRoundBootFailed = false;
        sharedRound = data;
        sharedRngSeed = data.seed >>> 0;
        syncSharedRoundClock();
    }

    function fetchSharedRound() {
        return requestSharedRound().then(function (data) {
            acceptSharedRound(data);
            state.round = data.round - 1;
            return data;
        });
    }

    function finishCurrentSharedRound() {
        state.matches.forEach(function (m) {
            if (m.phase === 'result') return;
            if (m.phase === 'bet') kickOffMatch(m);
            if (m.phase === 'live') fullTimeMatch(m, true);
        });
    }

    function refreshSharedRound() {
        if (sharedRoundPollPromise || !el.page || !el.page.isConnected) return;
        lastSharedRoundPoll = Date.now();
        sharedRoundPollPromise = requestSharedRound().then(function (data) {
            if (!sharedRound) {
                startSharedRound(data);
                return;
            }
            if (!el.page || !el.page.isConnected || data.round < sharedRound.round) return;
            if (data.round === sharedRound.round) {
                serverTimeOffset = Number(data.serverNow) - Date.now();
                sharedRound.startedAt = data.startedAt;
                sharedRound.duration = data.duration;
                syncSharedRoundClock();
                return;
            }

            finishCurrentSharedRound();
            acceptSharedRound(data);
            state.round = data.round - 1;
            newRound();
            applySharedRoundTiming();
            renderAll();
            saveGameState(true);
        }).catch(function (error) {
            console.warn('Could not refresh the shared Virtual Football round:', error.message);
        }).then(function () {
            sharedRoundPollPromise = null;
        });
    }

    function startSharedRound(data) {
        acceptSharedRound(data);
        state.round = data.round - 1;
        if (!bootHoldSaves) {
            startFreshSharedRound(data);
            return;
        }

        var bootId = bootSeq;
        fetchGameState().then(function (resumed) {
            if (bootId !== bootSeq) return;
            bootHoldSaves = false;
            if (resumed && Number(resumed.round) === Number(data.round)) {
                resetLocalSession();
                try {
                    restoreGameState(resumed);
                    loadSettledBets();
                    loadBookedBets();
                    return;
                } catch (error) {
                    console.warn('Could not restore the shared Virtual Football round:', error);
                }
            }
            startFreshSharedRound(data);
            loadSettledBets();
            loadBookedBets();
        }).catch(function (error) {
            if (bootId !== bootSeq) return;
            bootHoldSaves = false;
            console.warn('Could not load Virtual Football state after reconnecting:', error);
            startFreshSharedRound(data);
        });
    }

    function startFreshSharedRound(data) {
        resetLocalSession();
        state.round = data.round - 1;
        sharedRngSeed = data.seed >>> 0;
        newRound();
        applySharedRoundTiming();
        renderAll();
        saveGameState(true);
    }

    var lastSavedAt = 0;
    var lastSavedBody = '';
    var saveInFlight = false;
    var saveQueued = false;
    // The in-flight save request itself, so a clear can wait for it to land before
    // deleting the row it would otherwise put straight back.
    var savePending = null;
    // Set once the session has been cleared, so a save that was already on the wire
    // does not write the round back after the delete.
    var stateCleared = false;
    // Bumped whenever the session is reset, so a resume that is still in flight can
    // tell that the session it was about to restore has already been replaced.
    var bootSeq = 0;
    // Held from the boot placeholder round until the server has answered, so that
    // round — and the ticks it runs while waiting — can never be written over the
    // stored round being read back.
    var bootHoldSaves = false;

    function saveGameState(force) {
        if (bootHoldSaves || stateCleared) return;
        var user = currentUser();
        if (!user || !user.id || !state.matches.length) return;
        var now = Date.now();
        if (!force && now - lastSavedAt < STATE_SAVE_EVERY) return;

        var data = {
            userId: String(user.id),
            v: STATE_VERSION,
            sharedSeed: sharedRound ? sharedRound.seed : null,
            round: state.round,
            matches: state.matches.map(function (m) {
                return {
                    id: m.id,
                    leagueCode: m.leagueCode,
                    home: m.home,
                    away: m.away,
                    isPrimary: !!m.isPrimary,
                    hg: m.hg,
                    ag: m.ag,
                    stats: m.stats,
                    events: m.events,
                    shownH: m.shownH,
                    shownA: m.shownA,
                    minute: m.minute,
                    left: m.left,
                    total: m.total,
                    phase: m.phase,
                    market: m.market,
                    sel: m.sel,
                    bets: m.bets
                };
            }),
            selectedIdx: state.selectedIdx,
            market: state.market,
            leagueCode: state.league.code,
            // Bet slip: the staged ticket plus the server-backed result tabs.
            pending: state.pending,
            settledBets: state.settledBets,
            slipTab: state.slipTab,
            // Panels that read their rows from state rather than from the DOM.
            history: state.history,
            feed: state.feed,
            // Preferences.
            feedAll: state.feedAll,
            resultsAll: state.resultsAll,
            sound: state.sound,
            stakeValue: el.popStake ? (parseFloat(el.popStake.value) || 10) : 10
        };

        // The clocks are what actually change between snapshots, so the body is
        // compared to skip writes that would store an identical document. Only the
        // mirror is written here; the server stamps its own time on acceptance.
        var payload = JSON.stringify(data);
        if (!force && payload === lastSavedBody) return;
        lastSavedAt = now;
        lastSavedBody = payload;
        writeLocalMirror(data);

        if (saveInFlight) { saveQueued = true; return; }
        saveInFlight = true;
        console.log('[VF] saveGameState: POSTing round', data.round, 'matches', data.matches.length, 'force:', !!force);
        savePending = fetch(STATE_API, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload
        })
            .then(function (r) {
                if (!r.ok) throw new Error('state save failed: ' + r.status);
                return r.json();
            })
            .then(function (res) {
                saveInFlight = false;
                console.log('[VF] saveGameState: server accepted round', data.round, 'savedAt:', res && res.savedAt);
                // A session that was cleared while this was on the wire must not be
                // written back: the delete is what wins, and a re-save here would
                // resurrect the round the player just signed out of.
                if (stateCleared) return;
                // Preserve the server timestamp in the mirror for consistency.
                if (res && res.savedAt) {
                    data.savedAt = res.savedAt;
                    writeLocalMirror(data);
                }
                if (saveQueued) { saveQueued = false; saveGameState(true); }
            })
            .catch(function (err) {
                saveInFlight = false;
                console.warn('Virtual Football state not saved to server:', err.message);
                // The mirror is already written, so the round survives a reload even
                // while the server is unreachable. Retry on the next forced save.
                if (saveQueued && !stateCleared) { saveQueued = false; saveGameState(true); }
            });
        // Kept so a clear can wait for the write to land before deleting the row.
        savePending.catch(function () { /* already reported above */ });
    }

    function writeLocalMirror(data) {
        try { localStorage.setItem(STATE_KEY, JSON.stringify(data)); } catch (e) { /* private mode */ }
    }

    function readLocalMirror() {
        try {
            var raw = localStorage.getItem(STATE_KEY);
            if (!raw) return null;
            var data = JSON.parse(raw);
            return validState(data) ? data : null;
        } catch (e) { return null; }
    }

    // A snapshot is only resumable if it has fixtures and came from a build that
    // writes the shape this one reads. The version matters as much as the field
    // check: a round saved before states moved to the server has no `v` at all, and
    // restoring it would drop a document this code has no way to interpret.
    function validState(data) {
        return !!(data && data.v === STATE_VERSION &&
            sharedRound && Number(data.sharedSeed) === Number(sharedRound.seed) &&
            data.matches && data.matches.length);
    }

    // The server is asked first. The mirror is only consulted when that request
    // cannot be answered at all — offline, or before the server has ever seen this
    // account — so a device that is merely behind still resumes the server's round.
    function fetchGameState() {
        var user = currentUser();
        if (!user || !user.id) {
            console.warn('[VF] fetchGameState: no user logged in');
            return Promise.resolve(null);
        }
        console.log('[VF] fetchGameState: asking server for user', user.id);
        return fetch(STATE_API + '?userId=' + encodeURIComponent(user.id))
            .then(function (r) {
                console.log('[VF] fetchGameState: server responded', r.status);
                if (!r.ok) throw new Error('state load failed: ' + r.status);
                return r.json();
            })
            .then(function (res) {
                console.log('[VF] fetchGameState: parsed', res ? ('success=' + res.success + ' state=' + (res.state ? ('round ' + res.state.round + ' matches ' + (res.state.matches || []).length) : 'null')) : 'null');
                if (!res || !res.success) {
                    var mirror = readLocalMirror();
                    if (mirror && mirror.userId === String(user.id)) {
                        console.log('[VF] server error — resuming from local mirror: round', mirror.round);
                        return mirror;
                    }
                    return null;
                }
                var data = res.state;
                if (validState(data)) return data;
                var mirror = readLocalMirror();
                if (mirror && mirror.userId === String(user.id)) {
                    console.log('[VF] server empty — resuming from local mirror: round', mirror.round);
                    return mirror;
                }
                return null;
            })
            .catch(function (err) {
                console.warn('[VF] fetchGameState error:', err.message);
                var mirror = readLocalMirror();
                var ok = mirror && mirror.userId === String(user.id);
                console.log('[VF] fetchGameState fallback to mirror:', ok ? ('round ' + mirror.round) : 'none');
                return ok ? mirror : null;
            });
    }

    // `forUserId` is the account being signed out of, passed in rather than looked
    // up: by the time the shell announces the logout it has usually already cleared
    // `currentUser`, so reading it here would find nobody and the stored round
    // would survive for whoever signs in next on this device.
    function clearGameState(forUserId) {
        try { localStorage.removeItem(STATE_KEY); } catch (e) { /* private mode */ }
        lastSavedAt = 0;
        lastSavedBody = '';
        saveQueued = false;
        stateCleared = true;

        // The server copy has to go too, or the next sign-in on this device would be
        // handed the previous player's round. A save may already be on the wire, so
        // the delete is chained behind it — otherwise that save could land after the
        // delete and put the round straight back.
        var user = currentUser();
        var id = forUserId || (user && user.id);
        if (!id) return;
        id = encodeURIComponent(id);
        var pending = savePending;
        savePending = null;
        Promise.resolve(pending)
            .catch(function () { /* the save already reported its own failure */ })
            .then(function () {
                return fetch(STATE_API + '?userId=' + id, { method: 'DELETE' });
            })
            .catch(function (err) { console.warn('Virtual Football state not cleared:', err.message); });
    }

    function applySharedRoundTiming() {
        syncSharedRoundClock();
        if (!sharedRound || !state.matches.length) return;

        var phaseElapsed = Number(sharedRound.phaseElapsed) || 0;
        state.matches.forEach(function (m) {
            syncMatchToSharedClock(m, sharedRound.phase, phaseElapsed, true);
        });
    }

    function syncMatchToSharedClock(m, phase, phaseElapsed, quiet) {
        if (phase === 'bet') {
            if (m.phase !== 'bet') return;
            m.total = BET_SECONDS;
            m.left = Math.max(0, BET_SECONDS - phaseElapsed);
            return;
        }

        if (m.phase === 'bet') kickOffMatch(m);
        if (phase === 'live') {
            if (m.phase !== 'live') return;
            m.total = LIVE_SECONDS;
            m.left = Math.max(0, LIVE_SECONDS - phaseElapsed);
            m.minute = Math.min(90, Math.max(0, phaseElapsed * (90 / LIVE_SECONDS)));
            while (m.events.length && m.events[0].minute <= m.minute) {
                onEvent(m.events.shift(), m, quiet);
            }
            return;
        }

        if (m.phase === 'live') fullTimeMatch(m, quiet);
        if (m.phase === 'result') {
            m.total = RESULT_SECONDS;
            m.left = Math.max(0, RESULT_SECONDS - phaseElapsed);
            m.minute = 90;
        }
    }

    function restoreGameState(data) {
        state.round = data.round || 0;
        state.market = data.market || 'winner';
        state.selectedIdx = data.selectedIdx || 0;
        state.league = LEAGUES.find(function (lg) { return lg.code === data.leagueCode; }) || LEAGUES[0];

        state.matches = data.matches.map(function (m) {
            return {
                id: m.id,
                leagueCode: m.leagueCode,
                home: m.home,
                away: m.away,
                isPrimary: !!m.isPrimary,
                hg: m.hg || 0,
                ag: m.ag || 0,
                stats: m.stats || {},
                // The events still to come are part of the fixture, not the results.
                events: m.events || [],
                shownH: m.shownH || 0,
                shownA: m.shownA || 0,
                minute: m.minute || 0,
                left: m.left || 0,
                total: m.total || BET_SECONDS,
                phase: m.phase || 'bet',
                market: m.market || 'winner',
                sel: m.sel || null,
                bets: m.bets || [],
                rates: goalRates(m.home, m.away)
            };
        });

        state.settledBets = data.settledBets || [];
        state.slipTab = data.slipTab || 'open';
        state.history = data.history || [];
        state.feed = data.feed || [];
        state.feedAll = !!data.feedAll;
        state.resultsAll = !!data.resultsAll;
        state.sound = !!data.sound;

        // The popup and the slip are UI, not session: both start shut.
        state.marketIdx = -1;
        state.modalLeagueIdx = 0;

        applySharedRoundTiming();

        // A staged pick carries a reference to its match. JSON round-trips that into
        // a frozen copy, which would go stale against the live fixture, so every
        // restored pick is re-pointed at the match object it belongs to — and one
        // whose match is gone, or whose betting window has run out, is dropped
        // because it can no longer be placed. Shared server timing determines
        // whether that betting window is still open.
        var byId = {};
        state.matches.forEach(function (m) { byId[m.id] = m; });
        state.pending = (data.pending || []).filter(function (p) {
            var m = p && p.match && byId[p.match.id];
            return m && m.phase === 'bet' && (m.left || 0) > 0;
        }).map(function (p) {
            p.match = byId[p.match.id];
            return p;
        });

        // Keep the shared fixtures through full time until the server publishes
        // the next round; never invent a local round boundary.
        var resumable = state.matches.some(function (m) {
            return m.phase === 'bet' || m.phase === 'live' || (m.phase === 'result' && (m.left || 0) > 0);
        });
        if (!resumable && !sharedRound) { newRound(); return; }

        // The rows and the popup have to be rebuilt against the restored data.
        listSig = null;
        marketSig = null;
        if (el.mkmodal) el.mkmodal.hidden = true;
        if (el.matches) el.matches.innerHTML = '';
        if (el.ticker) el.ticker.innerHTML = '';

        if (timer) clearInterval(timer);
        timer = setInterval(tickMatches, 250);
        if (data.stakeValue && el.popStake) el.popStake.value = data.stakeValue;
        // renderAll covers the list, the board, the slip, the shower and the results.
        renderAll();
        setStatus(sharedRound && sharedRound.phase === 'result'
            ? 'full time — next round soon'
            : 'betting open — round ' + state.round);
        // Re-stamp immediately so each device resumes the same shared fixtures.
        saveGameState(true);
    }

    // Credit winnings to user wallet
    function creditWinningsToWallet(amount) {
        var user = currentUser();
        if (!user.id) return;
        if (typeof window.addToWallet === 'function') {
            window.addToWallet(user.id, amount, 'virtual-football-win', 'Virtual Football Win');
        } else {
            // Fallback: update localStorage balance
            user.balance = (parseFloat(user.balance) || 0) + amount;
            try { localStorage.setItem('currentUser', JSON.stringify(user)); } catch (e) {}
            try { sessionStorage.setItem('currentUser', JSON.stringify(user)); } catch (e) {}
        }
        renderBalance();
    }

    // Show win celebration popup
    function showWinCelebration(wonBets) {
        if (!el.winCelebration) return;
        var first = wonBets[0];
        var match = first.match;
        var totalWon = wonBets.reduce(function (sum, w) { return sum + w.ret; }, 0);
        el.winCelebration.innerHTML =
            '<div class="vf-win-inner">' +
                '<div class="vf-win-icon">&#127881;</div>' +
                '<div class="vf-win-title">BIG WIN!</div>' +
                '<div class="vf-win-match">' + match.home.code + ' ' + match.hg + ' : ' + match.ag + ' ' + match.away.code + '</div>' +
                '<div class="vf-win-amount">+' + money(totalWon) + '</div>' +
                '<div class="vf-win-bets">' + wonBets.length + ' bet' + (wonBets.length > 1 ? 's' : '') + ' won</div>' +
            '</div>';
        el.winCelebration.hidden = false;
        // Auto close after 5 seconds
        setTimeout(function () {
            if (el.winCelebration) el.winCelebration.hidden = true;
        }, 5000);
    }

    // Animated activity arrows on the simulator screen. Attack arrows
    // (green) fly toward the opponent's goal, defend arrows (red) fly
    // back toward the attacker's own goal, other events ride a neutral
    // arrow. Arrows stack on cycling lanes so simultaneous events stay
    // readable, like the activity trace on a betting site.
    var ACT_LANES = [30, 42, 54, 66, 78];
    var actLane = 0;

    function pitchEvent(ev, m) {
        if (!el.pitchOverlay || m.phase !== 'live') return;
        var isHome = ev.side === 0;
        var kind = 'neutral';
        if (ev.type === 'attack') kind = 'attack';
        else if (ev.type === 'defense') kind = 'defense';
        else if (ev.type === 'goal') kind = 'goal';

        var team = isHome ? m.home : m.away;
        var typeInfo = EVENT_TYPES.find(function (t) { return t.key === ev.type; }) || EVENT_TYPES[0];
        var label = kind === 'attack' ? 'ATTACK' : kind === 'defense' ? 'DEFEND' : kind === 'goal' ? 'GOAL' : typeInfo.label;

        var a = document.createElement('div');
        a.className = 'vf-act-arrow is-' + kind + (isHome ? ' is-home' : ' is-away');
        a.style.top = ACT_LANES[actLane % ACT_LANES.length] + '%';
        actLane++;

        var glyph = document.createElement('span');
        glyph.className = 'vf-act-glyph';
        glyph.textContent = typeInfo.icon;

        var text = document.createElement('span');
        text.className = 'vf-act-text';
        var b = document.createElement('b');
        b.textContent = team.code + ' ' + label;
        var sub = document.createElement('span');
        sub.className = 'vf-act-sub';
        sub.textContent = ev.minute + "'  " + (isHome ? m.home.code : m.away.code) + ' vs ' + (isHome ? m.away.code : m.home.code);
        text.appendChild(b);
        text.appendChild(sub);

        a.appendChild(glyph);
        a.appendChild(text);
        el.pitchOverlay.appendChild(a);

        // cap the overlay, then drop the arrow once its flight ends
        while (el.pitchOverlay.children.length > 8) el.pitchOverlay.removeChild(el.pitchOverlay.firstChild);
        setTimeout(function () {
            if (a.parentNode) a.parentNode.removeChild(a);
        }, 2700);
    }

    // Goal animation on the simulator screen
    function showGoalAnimation(team, minute, isHome) {
        if (!el.goalAnim) return;
        var sideLabel = isHome ? 'HOME' : 'AWAY';
        el.goalAnim.innerHTML =
            '<div class="vf-goal-anim-inner">' +
                '<div class="vf-goal-anim-ball">⚽</div>' +
                '<div class="vf-goal-anim-text">GOAL</div>' +
                '<div class="vf-goal-anim-sub">' + team.code + ' · ' + sideLabel + ' · ' + minute + "'" + '</div>' +
            '</div>';
        el.goalAnim.hidden = false;
        setTimeout(function () {
            el.goalAnim.hidden = true;
            el.goalAnim.innerHTML = '';
        }, 2200);
    }

    function onEvent(ev, m, quiet) {
        var team = ev.side === 0 ? m.home : m.away;
        var typeInfo = EVENT_TYPES.find(function(t) { return t.key === ev.type; }) || EVENT_TYPES[0];
        
        if (ev.type === 'goal') {
            if (ev.side === 0) m.shownH++; else m.shownA++;
            addTickerItem(ev.minute, team.code, ev.side === 0, m.shownH, m.shownA, m.home.code, m.away.code);
            addFeedItem(ev, m);
            if (!quiet) cheer();
        } else {
            addTickerItem(ev.minute, team.code + ' ' + typeInfo.label, false, m.shownH, m.shownA, m.home.code, m.away.code);
        }
        
        // The simulator screen trace: arrows fly across the pitch only
        // while the clock is running, so the full-time burst of leftover
        // events does not replay as arrows.
        if (!quiet && m === currentMatch() && m.phase === 'live' && m.left > 0) pitchEvent(ev, m);

        // Goal animation on pitch for the selected match
        if (!quiet && m === currentMatch() && ev.type === 'goal' && m.phase === 'live') {
            showGoalAnimation(team, ev.minute, ev.side === 0);
        }

        if (m === currentMatch()) {
            var tag = document.createElement('span');
            tag.className = 'vf-event is-' + ev.type;
            tag.textContent = ev.minute + "'  " + typeInfo.icon + ' ' + team.code + ' ' + typeInfo.label;
            tag.style.color = typeInfo.color;
            el.matchEvents.appendChild(tag);
            el.matchEvents.scrollTop = el.matchEvents.scrollHeight;

            if (!quiet && ev.type === 'goal') {
                el.goalFlash.hidden = false;
                setTimeout(function () { el.goalFlash.hidden = true; }, 900);
                el.homeGoals.textContent = String(m.shownH);
                el.awayGoals.textContent = String(m.shownA);
            }
        }
    }

    function addTickerItem(minute, code, isHome, hg, ag, homeCode, awayCode) {
        if (!el.ticker) return;
        var s = document.createElement('span');
        var lead = document.createElement('b');
        lead.textContent = minute + "' ";
        s.appendChild(lead);
        s.appendChild(document.createTextNode(code + ' GOAL  '));
        var sc = document.createElement('b');
        sc.textContent = hg + ':' + ag;
        s.appendChild(sc);
        el.ticker.insertBefore(s, el.ticker.firstChild);
        while (el.ticker.children.length > 12) el.ticker.removeChild(el.ticker.lastChild);
    }

    // The goal shower: one row per goal from any match in the round. Rows are kept
    // in state.feed and the panel is re-rendered from it, so the league tab and
    // the THIS LEAGUE / ALL switch can filter the whole feed and not just the rows
    // that arrive after the switch.
    function addFeedItem(goal, m) {
        var team = goal.side === 0 ? m.home : m.away;
        state.feed.push({
            minute: goal.minute,
            side: goal.side,
            team: team.name,
            home: m.home.name,
            away: m.away.name,
            hg: m.shownH,
            ag: m.shownA,
            league: m.leagueCode
        });
        while (state.feed.length > FEED_MAX) state.feed.shift();
        renderFeed();
    }

    function renderFeed() {
        if (!el.feed) return;
        // ALL shows every league; otherwise only the league picked in the tab bar.
        var rows = state.feedAll ? state.feed : state.feed.filter(function (g) {
            return g.league === state.league.code;
        });
        el.feed.innerHTML = '';
        if (!rows.length) {
            var none = document.createElement('div');
            none.className = 'vf-empty';
            none.textContent = 'waiting for the first goal…';
            el.feed.appendChild(none);
        } else {
            rows.slice().reverse().forEach(function (g) {
                var row = document.createElement('div');
                row.className = 'vf-feed-row is-new';

                var min = document.createElement('span');
                min.className = 'vf-feed-min';
                min.textContent = g.minute + "'";

                var what = document.createElement('span');
                what.className = 'vf-feed-what';
                what.textContent = 'GOAL · ' + g.team;

                var sub = document.createElement('span');
                sub.className = 'vf-feed-sub';
                sub.textContent = g.home + ' ' + g.hg + ' : ' + g.ag + ' ' + g.away + '   ' + g.league;

                row.appendChild(min);
                row.appendChild(what);
                row.appendChild(sub);
                el.feed.appendChild(row);
            });
        }
        if (el.feedCount) el.feedCount.textContent = rows.length;
        if (el.feedScope) {
            el.feedScope.textContent = state.feedAll ? 'ALL LEAGUES' : 'THIS LEAGUE';
            el.feedScope.className = 'vf-scope' + (state.feedAll ? ' is-all' : '');
        }
    }

    function won(bet, hg, ag) {
        switch (bet.pick) {
            case '1': return hg > ag;
            case 'X': return hg === ag;
            case '2': return hg < ag;
            case '1X': return hg >= ag;
            case '12': return hg !== ag;
            case 'X2': return hg <= ag;
            case 'O': return hg + ag >= 3;
            case 'U': return hg + ag < 3;
            case 'O35': return hg + ag >= 4;
            case 'U15': return hg + ag <= 1;
            case 'Y': return hg > 0 && ag > 0;
            case 'N': return hg === 0 || ag === 0;
            case 'OTH': return !onBoard(hg, ag);
            default: {
                var p = bet.pick.split('-');
                return hg === parseInt(p[0], 10) && ag === parseInt(p[1], 10);
            }
        }
    }

    function onBoard(h, a) {
        return SCORE_GRID.some(function (s) { return s[0] === h && s[1] === a; });
    }

    function stakeValue() {
        var v = parseFloat(el.stake.value);
        return isFinite(v) && v > 0 ? v : 0;
    }

    function currentUser() {
        try { return JSON.parse(sessionStorage.getItem('currentUser') || localStorage.getItem('currentUser') || '{}'); }
        catch (e) { return {}; }
    }

    // Records one committed line. The wallet debit for the whole ticket is taken by
    // the popup before this runs, so this only has to file the bet and settle it
    // later against the committed score.
    function pushBet(pick, odds, label, stake, m, slipId) {
        var match = m || currentMatch();
        if (match.phase !== 'bet') return;
        if (match.bets.some(function (b) { return b.pick === pick; })) return;
        match.bets.push({
            id: match.id + ':' + pick,
            slipId: slipId,
            matchId: match.id,
            pick: pick, label: label, odds: odds, stake: stake
        });
        renderBalance();
    }

    function renderAll() {
        try {
            renderLeagues();
            renderClubs();
            renderMatchList();
            renderTabs();
            renderMatch(currentMatch());
            renderOdds(false, currentMatch());
            renderSlipPop();
            renderFeed();
            renderHistory();
            renderBalance();
        } catch (e) { console.warn('renderAll error:', e); }
    }

    function renderBalance() {
        var bal = parseFloat(currentUser().balance) || 0;
        var nodes = document.querySelectorAll('[data-wallet-display]');
        for (var i = 0; i < nodes.length; i++) nodes[i].textContent = money(bal);
    }

    function renderLeagues() {
        if (!el.leagues) return;
        el.leagues.innerHTML = '';
        LEAGUES.forEach(function (lg) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vf-league' + (state.league.code === lg.code ? ' is-on' : '');
            b.innerHTML = '<small>' + lg.code + '</small> ' + lg.name;
            b.addEventListener('click', function () {
                if (state.league.code === lg.code) return;
                // The open market belongs to the league being left, so it goes with it.
                closeMarketModal();
                state.league = lg;
                state.selectedIdx = -1;
                // Land on the first match of the league just switched to, so the
                // simulator always shows something from the league being viewed.
                var first = -1;
                for (var i = 0; i < state.matches.length; i++) {
                    if (state.matches[i].leagueCode === lg.code) { first = i; break; }
                }
                state.selectedIdx = first;
                if (first >= 0) {
                    state.market = state.matches[first].market || 'winner';
                }
                renderLeagues();
                renderClubs();
                renderMatchList();
                renderTabs();
                renderMatch(currentMatch());
                renderOdds(false, currentMatch());
                // The shower and the results both follow the league tab unless the
                // user has switched either one to ALL.
                renderFeed();
                renderHistory();
            });
            el.leagues.appendChild(b);
        });
    }

    // Signature of the list's structure. The 250ms tick only rewrites the phase,
    // score and clock cells, so rows are not rebuilt under the cursor mid-click
    // and the scroll position is never reset. Selection and the open market are
    // NOT part of it: both are classes the tick already repaints, and folding them
    // in would tear every row down on each open and close.
    var listSig = null;

    function matchListSig(list) {
        var parts = [state.league.code, String(state.round)];
        for (var i = 0; i < list.length; i++) parts.push(list[i].id);
        return parts.join('|');
    }

    function toggleMatchMarket(match, forceOpen) {
        var idx = state.matches.indexOf(match);
        if (idx < 0) return;
        if (!forceOpen && marketOpen() && state.matches[state.marketIdx] === match) {
            closeMarketModal();
            return;
        }
        selectMatch(idx);
        openMarketModal(idx);
    }

    function renderMatchList() {
        if (!el.matches) return;
        try {
            var list = state.matches.filter(function (m) { return m.leagueCode === state.league.code; });
            var sig = matchListSig(list);

            // Structure changed (league, round): build the rows.
            if (sig !== listSig) {
                listSig = sig;
                state.expandedMatchIdx = -1;
                el.matches.innerHTML = '';
                list.forEach(function (m) {
                var idx = state.matches.indexOf(m);
                var row = document.createElement('div');
                row.className = 'vf-match';
                row.innerHTML =
                    '<button class="vf-match-bar" type="button"></button>' +
                    '<div class="vf-match-mid">' +
                    '<div class="vf-match-fixtures">' +
                    '<span class="vf-mp"></span>' +
                    '<span class="vf-mf-code vf-mf-home"></span>' +
                    '<span class="vf-mf-vs">vs</span>' +
                    '<span class="vf-mf-code vf-mf-away"></span>' +
                    '</div>' +
                    '<div class="vf-match-sub">' +
                    '<span class="vf-score-badge"></span>' +
                    '<span class="vf-mc vf-mc-clock"></span>' +
                    '</div>' +
                    '</div>' +
                    '<div class="vf-match-right"><span class="vf-mc vf-mf-league"></span>' +
                    '<button class="vf-mf-plus" type="button" title="Open market popup" aria-expanded="false">+</button></div>' +
                    '<div class="vf-inline-markets" hidden></div>';

                var ref = row._vf = {
                    match: m,
                    idx: idx,
                    bar: row.querySelector('.vf-match-bar'),
                    phase: row.querySelector('.vf-mp'),
                    home: row.querySelector('.vf-mf-home'),
                    away: row.querySelector('.vf-mf-away'),
                    score: row.querySelector('.vf-score-badge'),
                    clock: row.querySelector('.vf-mc-clock'),
                    league: row.querySelector('.vf-mf-league'),
                    plus: row.querySelector('.vf-mf-plus'),
                    inline: row.querySelector('.vf-inline-markets'),
                    inlineSig: ''
                };
                ref.inline.id = 'vf-inline-markets-' + idx;
                ref.home.textContent = m.home.name;
                ref.away.textContent = m.away.name;
                ref.home.style.setProperty('--vf-team-color', m.home.colors[0]);
                ref.away.style.setProperty('--vf-team-color', m.away.colors[0]);
                ref.league.textContent = m.leagueCode;
                ref.bar.setAttribute('aria-label', 'Open markets for ' + m.home.name + ' vs ' + m.away.name);
                ref.bar.setAttribute('aria-controls', ref.inline.id);

                // The row and its bar reveal the fixture's markets inline.
                row.addEventListener('click', function (event) {
                    if (event.target.closest('.vf-inline-markets')) return;
                    toggleInlineMatch(ref.match);
                });
                ref.bar.addEventListener('click', function (event) {
                    event.stopPropagation();
                    toggleInlineMatch(ref.match);
                });

                // Keep the existing popup shortcut separate from inline expansion.
                ref.plus.addEventListener('click', function (e) {
                    e.stopPropagation();
                    toggleMatchMarket(ref.match);
                });

                el.matches.appendChild(row);
            });
        }

        // Volatile part: phase, goal count and clock of every row.
        for (var i = 0; i < el.matches.children.length; i++) {
            var row = el.matches.children[i];
            var ref = row._vf;
            if (!ref) continue;
            var m = ref.match;
            var isLive = m.phase === 'live';
            var isDone = m.phase === 'result';
            var phaseLabel = isLive ? 'LIVE' : isDone ? 'FT' : 'BET';
            var phaseClass = isLive ? 'live' : isDone ? 'done' : 'bet';
            // Clock: seconds left to place a bet, the running minute while live,
            // and nothing at full time — a settled match has no countdown left.
            var clockText = isLive ? minuteText(m) + "'" : isDone ? '' : Math.ceil(m.left || 0) + 's';
            // Goals: the running count while live (goals not reached yet must stay
            // hidden), the settled hg:ag once the match is over.
            var scoreText = isDone ? m.hg + ' : ' + m.ag
                : isLive ? m.shownH + ' : ' + m.shownA : 'vs';

            var rowClass = 'vf-match' + (ref.idx === state.selectedIdx ? ' is-sel' : '') +
                (isLive ? ' is-live' : '') + (isDone ? ' is-done' : '');
            if (row.className !== rowClass) row.className = rowClass;
            var phaseNodeClass = 'vf-mp ' + phaseClass;
            if (ref.phase.className !== phaseNodeClass) ref.phase.className = phaseNodeClass;
            if (ref.phase.textContent !== phaseLabel) ref.phase.textContent = phaseLabel;
            var scoreNodeClass = 'vf-score-badge' +
                (isLive ? ' is-live' : isDone ? ' is-done' : '');
            if (ref.score.className !== scoreNodeClass) ref.score.className = scoreNodeClass;
            if (ref.score.textContent !== scoreText) ref.score.textContent = scoreText;
            if (ref.clock.textContent !== clockText) ref.clock.textContent = clockText;
            var clockDisplay = clockText ? '' : 'none';
            if (ref.clock.style.display !== clockDisplay) ref.clock.style.display = clockDisplay;
            var homeClass = 'vf-mf-code' + (isDone && m.hg > m.ag ? ' is-win' : '');
            if (ref.home.className !== homeClass) ref.home.className = homeClass;
            var open = marketOpen() && ref.idx === state.marketIdx;
            var plusClass = 'vf-mf-plus' + (open ? ' is-on' : '');
            if (ref.plus.className !== plusClass) ref.plus.className = plusClass;
            var expanded = open ? 'true' : 'false';
            if (ref.plus.getAttribute('aria-expanded') !== expanded) ref.plus.setAttribute('aria-expanded', expanded);
            var plusText = open ? '−' : '+';
            if (ref.plus.textContent !== plusText) ref.plus.textContent = plusText;
            ref.plus.title = open ? 'Close market popup' : 'Open market popup';
            var inlineOpen = state.expandedMatchIdx === ref.idx;
            ref.inline.hidden = !inlineOpen;
            row.classList.toggle('is-expanded', inlineOpen);
            if (ref.bar.getAttribute('aria-expanded') !== String(inlineOpen)) {
                ref.bar.setAttribute('aria-expanded', String(inlineOpen));
            }
            var barLabel = (inlineOpen ? 'Close' : 'Open') +
                ' markets for ' + m.home.name + ' vs ' + m.away.name;
            if (ref.bar.getAttribute('aria-label') !== barLabel) {
                ref.bar.setAttribute('aria-label', barLabel);
            }
            if (inlineOpen) {
                var inlineSig = inlineMarketSigFor(m);
                if (inlineSig !== ref.inlineSig) {
                    ref.inlineSig = inlineSig;
                    renderInlineMarkets(row, m);
                }
            }
        }

        // Keep the popup honest across a league switch, a new round or a row that
        // no longer exists: a market for a match that is gone is just a dead card.
        if (marketOpen()) {
            var shown = state.matches[state.marketIdx];
            if (!shown || shown.leagueCode !== state.league.code) closeMarketModal();
            else refreshMarketModal();
        }

        if (el.listCount) el.listCount.textContent = list.length;
        if (el.roundTag) el.roundTag.textContent = state.league.code + ' ROUND ' + state.round;
    } catch (e) { console.warn('renderMatchList error:', e); }
    }

    function inlineMarketSigFor(match) {
        var picks = state.pending.filter(function (pick) {
            return pick.match && pick.match.id === match.id;
        }).map(function (pick) { return pick.pick; }).sort().join(',');
        return [marketSigFor(match), state.expandedMarketFilter, JSON.stringify(match.stats || {}), picks].join('|');
    }

    function toggleInlineMatch(match) {
        var idx = state.matches.indexOf(match);
        if (idx < 0) return;
        if (state.expandedMatchIdx === idx) {
            state.expandedMatchIdx = -1;
            state.expandedMarketFilter = 'ALL';
            renderMatchList();
            return;
        }
        state.expandedMatchIdx = idx;
        state.expandedMarketFilter = 'ALL';
        selectMatch(idx);
    }

    function renderInlineMarkets(row, match) {
        var ref = row._vf;
        if (!ref || !ref.inline) return;
        var inline = ref.inline;
        inline.textContent = '';
        var filters = document.createElement('div');
        filters.className = 'vf-inline-market-filters';
        filters.setAttribute('role', 'group');
        filters.setAttribute('aria-label', 'Filter markets');

        function addFilter(key, title) {
            var button = document.createElement('button');
            button.type = 'button';
            button.className = 'vf-inline-market-filter' +
                (state.expandedMarketFilter === key ? ' is-on' : '');
            button.setAttribute('data-market-filter', key);
            button.setAttribute('aria-pressed', String(state.expandedMarketFilter === key));
            button.textContent = title;
            button.addEventListener('click', function (event) {
                event.stopPropagation();
                state.expandedMarketFilter = key;
                if (key !== 'ALL') {
                    match.market = key;
                    if (currentMatch().id === match.id) {
                        state.market = key;
                        renderTabs();
                        renderOdds(false, match);
                    }
                }
                ref.inlineSig = inlineMarketSigFor(match);
                renderInlineMarkets(row, match);
            });
            filters.appendChild(button);
        }

        addFilter('ALL', 'ALL');
        MARKETS.forEach(function (market) {
            addFilter(market.key, market.title.replace(/_/g, ' '));
        });
        inline.appendChild(filters);

        var visibleMarkets = state.expandedMarketFilter === 'ALL'
            ? MARKETS
            : MARKETS.filter(function (market) { return market.key === state.expandedMarketFilter; });
        var groups = document.createElement('div');
        groups.className = 'vf-inline-market-groups';
        visibleMarkets.forEach(function (market) {
            var section = document.createElement('section');
            section.className = 'vf-inline-market-group';
            var heading = document.createElement('h3');
            heading.className = 'vf-inline-market-title';
            heading.textContent = market.title.replace(/_/g, ' ');
            section.appendChild(heading);

            var odds = document.createElement('div');
            odds.className = 'vf-inline-market-odds';
            buildBoard(match, market.key).forEach(function (pick) {
                var button = document.createElement('button');
                button.type = 'button';
                var sideClass = market.key === 'winner' && pick.pick === '1' ? ' vf-team-home-odd' :
                    market.key === 'winner' && pick.pick === '2' ? ' vf-team-away-odd' : '';
                button.className = 'vf-odd' + sideClass + (isPending(pick, match) ? ' is-on' : '');
                if (sideClass) {
                    button.style.setProperty('--vf-odd-team-color',
                        pick.pick === '1' ? match.home.colors[0] : match.away.colors[0]);
                }
                button.disabled = match.phase !== 'bet';
                button.setAttribute('aria-pressed', String(isPending(pick, match)));
                var label = document.createElement('span');
                label.className = 'vf-odd-label';
                label.textContent = pick.label;
                var value = document.createElement('span');
                value.className = 'vf-odd-val';
                value.textContent = pick.odds.toFixed(2);
                button.appendChild(label);
                button.appendChild(value);
                button.addEventListener('click', function (event) {
                    event.stopPropagation();
                    match.market = market.key;
                    if (currentMatch().id === match.id) {
                        state.market = market.key;
                        renderTabs();
                        renderOdds(false, match);
                    }
                    togglePending(pick, match);
                    renderSlipPop();
                    saveGameState(true);
                    ref.inlineSig = inlineMarketSigFor(match);
                    renderInlineMarkets(row, match);
                });
                odds.appendChild(button);
            });
            section.appendChild(odds);
            groups.appendChild(section);
        });
        inline.appendChild(groups);
        var closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'vf-inline-market-close';
        closeButton.textContent = 'Close markets';
        closeButton.setAttribute('aria-label', 'Close markets for ' + match.home.name + ' vs ' + match.away.name);
        closeButton.addEventListener('click', function (event) {
            event.stopPropagation();
            if (state.expandedMatchIdx === ref.idx) state.expandedMatchIdx = -1;
            state.expandedMarketFilter = 'ALL';
            renderMatchList();
        });
        inline.appendChild(closeButton);
        var current = currentMatch();
        if (current) buildGrid(current.rates);
    }

    // The popup market for one list row. Built on open and on every market / phase /
    // staged-pick change, never on the 250ms tick, so the odds under the finger are
    // the same nodes the click lands on.
    var marketSig = null;

    function marketSigFor(m) {
        if (!m) return '';
        var picks = 0;
        for (var i = 0; i < state.pending.length; i++) {
            if (state.pending[i].match && state.pending[i].match.id === m.id) picks++;
        }
        return [m.id, m.market, m.phase, m.shownH, m.shownA, m.hg, m.ag, picks].join('|');
    }

    function openMarketModal(idx) {
        if (!el.mkmodal) return;
        var m = state.matches[idx];
        if (!m) return;
        state.marketIdx = idx;
        if (!m.market) m.market = 'winner';
        el.mkmodal.hidden = false;
        marketSig = marketSigFor(m);
        buildMarketModal(m);
        renderMatchList();
    }

    // Single test for "a market popup is up", so the rows never have to reach into
    // the element themselves.
    function marketOpen() { return !!(el.mkmodal && !el.mkmodal.hidden); }

    function closeMarketModal() {
        if (!marketOpen()) return;
        el.mkmodal.hidden = true;
        state.marketIdx = -1;
        marketSig = null;
        if (el.mkTabs) el.mkTabs.innerHTML = '';
        if (el.mkOdds) el.mkOdds.innerHTML = '';
        renderMatchList();
    }

    // Cheap guard so the tick only repaints the popup when its numbers moved. The
    // header line is repainted every tick because it carries the running clock;
    // the tabs and odds are only rebuilt when the signature actually changes, so
    // the buttons under the finger are never swapped out mid-click.
    function refreshMarketModal() {
        var m = state.matches[state.marketIdx];
        if (el.mkScore && m) el.mkScore.textContent = marketScoreText(m);
        var sig = marketSigFor(m);
        if (sig === marketSig) return;
        marketSig = sig;
        if (m) buildMarketModal(m);
    }

    function marketScoreText(m) {
        if (m.phase === 'result') return m.hg + ' : ' + m.ag;
        if (m.phase === 'live') return m.shownH + ' : ' + m.shownA + "  " + minuteText(m) + "'";
        return Math.ceil(m.left || 0) + 's';
    }

    function buildMarketModal(m) {
        if (!el.mkTabs || !el.mkOdds) return;
        if (el.mkLeague) el.mkLeague.textContent = m.leagueCode;
        if (el.mkTeams) {
            el.mkTeams.textContent = '';
            var homeName = document.createElement('span');
            homeName.className = 'vf-mkmodal-home';
            homeName.textContent = m.home.name;
            homeName.style.setProperty('--vf-team-color', m.home.colors[0]);
            var awayName = document.createElement('span');
            awayName.className = 'vf-mkmodal-away';
            awayName.textContent = m.away.name;
            awayName.style.setProperty('--vf-team-color', m.away.colors[0]);
            el.mkTeams.appendChild(homeName);
            el.mkTeams.appendChild(document.createTextNode(' vs '));
            el.mkTeams.appendChild(awayName);
        }
        if (el.mkScore) el.mkScore.textContent = marketScoreText(m);

        el.mkTabs.innerHTML = '';
        el.mkOdds.innerHTML = '';
        MARKETS.forEach(function (def) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vf-mkmodal-tab' + (m.market === def.key ? ' is-on' : '');
            b.textContent = def.title.replace(/_/g, ' ');
            b.addEventListener('click', function () {
                m.market = def.key;
                m.sel = null;
                // The popup is built from the row's own market, so the left board is
                // repainted from that same key. Otherwise the two panels could end up
                // showing different markets for the same fixture.
                var cur = currentMatch();
                if (cur && m.id === cur.id) {
                    state.market = def.key;
                    renderTabs();
                    renderOdds(false, m);
                }
                marketSig = marketSigFor(m);
                buildMarketModal(m);
            });
            el.mkTabs.appendChild(b);
        });

        var def = MARKETS.filter(function (x) { return x.key === m.market; })[0] || MARKETS[0];
        var board = buildBoard(m, m.market);
        el.mkOdds.className = 'vf-mkmodal-odds' + (def.wide ? ' is-wide' : '');
        board.forEach(function (o) {
            var b = document.createElement('button');
            b.type = 'button';
            var sideClass = m.market === 'winner' && o.pick === '1' ? ' vf-team-home-odd' :
                m.market === 'winner' && o.pick === '2' ? ' vf-team-away-odd' : '';
            b.className = 'vf-odd' + sideClass + (isPending(o, m) ? ' is-on' : '');
            if (sideClass) {
                b.style.setProperty('--vf-odd-team-color',
                    o.pick === '1' ? m.home.colors[0] : m.away.colors[0]);
            }
            b.disabled = m.phase !== 'bet';
            b.innerHTML = '<span class="vf-odd-label"></span><span class="vf-odd-val"></span>';
            b.firstChild.textContent = o.label;
            b.lastChild.textContent = o.odds.toFixed(2);
            b.addEventListener('click', function () {
                if (togglePending(o, m)) b.classList.add('is-on');
                else b.classList.remove('is-on');
                renderSlipPop();
                saveGameState(true);
                closeMarketModal(); // Auto-close popup after selection
            });
            el.mkOdds.appendChild(b);
        });
        // buildBoard leaves GRID holding this row's rates. The simulator card reads
        // the same grid for the crests' prices, so it is put back to the loaded
        // fixture before anything else paints.
        var cur = currentMatch();
        if (cur) buildGrid(cur.rates);
    }

    // The real clubs of the active league, so switching a tab shows who is
    // actually playing in it rather than a generic label.
    function renderClubs() {
        if (!el.clubList) return;
        var lg = state.league;
        el.clubList.innerHTML = '';
        lg.pool.forEach(function (c) {
            var row = document.createElement('div');
            row.className = 'vf-club';
            var dot = document.createElement('span');
            dot.className = 'vf-club-dot';
            dot.style.background = c.colors[0];
            var nm = document.createElement('span');
            nm.className = 'vf-club-name';
            nm.textContent = c.name;
            var rt = document.createElement('span');
            rt.className = 'vf-club-rating';
            rt.textContent = c.rating;
            row.appendChild(dot);
            row.appendChild(nm);
            row.appendChild(rt);
            el.clubList.appendChild(row);
        });
        if (el.clubsTitle) el.clubsTitle.textContent = '> ' + lg.code + ' CLUBS';
        if (el.clubsCount) el.clubsCount.textContent = lg.pool.length;
    }

    // Opening a match from the list: the simulator card, its market tabs and its
    // odds board all switch to that fixture in one pass.
    function selectMatch(idx) {
        state.selectedIdx = idx;
        state.market = currentMatch().market || 'winner';
        renderMatchList();
        renderTabs();
        renderMatch(currentMatch());
        renderOdds(false, currentMatch());
        renderSlipPop();
    }

    function renderTabs() {
        if (!el.tabs) return;
        el.tabs.innerHTML = '';
        MARKETS.forEach(function (mk) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vf-tab' + (state.market === mk.key ? ' is-on' : '');
            b.textContent = mk.title.replace(/_/g, ' ');
            b.addEventListener('click', function () {
                state.market = mk.key;
                currentMatch().market = mk.key;
                renderTabs();
                renderOdds(false, currentMatch());
            });
            el.tabs.appendChild(b);
        });
    }

    function renderMatch(m) {
        var match = m || currentMatch();
        if (!match || !el.selLeague) return;
        try {
            el.selLeague.textContent = state.league.code;
            el.roundId.textContent = '#' + match.id;
            paintTeam(el.homeName, el.homeCrest, match.home);
            paintTeam(el.awayName, el.awayCrest, match.away);
            // Prime GRID from this match's rates so the crests' odds come off the same
            // grid as the board, whichever market is open.
            buildGrid(match.rates);
            var b = buckets();
            el.homeOdd.textContent = price(b.home).toFixed(2);
            el.awayOdd.textContent = price(b.away).toFixed(2);
            // score stays hidden while betting, then counts up goal by goal
            el.homeGoals.textContent = match.phase === 'bet' ? '-' : String(match.shownH);
            el.awayGoals.textContent = match.phase === 'bet' ? '-' : String(match.shownA);
            el.minute.textContent = match.phase === 'live' ? minuteText(match) + "'" : match.phase === 'result' ? 'FT' : "0'";
            el.matchEvents.innerHTML = '';
            if (el.pitchOverlay) el.pitchOverlay.innerHTML = '';
            // ball animation: add is-live class to pitch during live phase
            var pitch = el.page ? el.page.querySelector('.vf-pitch') : null;
            if (pitch) {
                if (match.phase === 'live') pitch.classList.add('is-live');
                else pitch.classList.remove('is-live');
            }
            paintClock(match);
        } catch (e) { console.warn('renderMatch error:', e); }
    }

    // The shield is painted from the club's own two colours in its own kit
    // pattern, so each side reads as itself at badge size. There is no crest image
    // to load: the project ships no /media/crests/ assets, and requesting them only
    // produced a 404 per club before falling back to these initials anyway.
    function crestBackground(team) {
        var a = team.colors[0], b = team.colors[1];
        switch (team.kit) {
            case 'stripes': return 'repeating-linear-gradient(90deg,' + a + ' 0 3px,' + b + ' 3px 6px)';
            case 'hoops': return 'repeating-linear-gradient(180deg,' + a + ' 0 3px,' + b + ' 3px 6px)';
            case 'halves': return 'linear-gradient(100deg,' + a + ' 0 48%,' + b + ' 48% 100%)';
            case 'sash': return 'linear-gradient(118deg,' + b + ' 0 30%,' + a + ' 30% 68%,' + b + ' 68% 100%)';
            default: return 'linear-gradient(180deg,' + a + ' 0 62%,' + b + ' 62% 100%)';
        }
    }

    function paintTeam(nameEl, crestEl, team) {
        nameEl.textContent = team.name;
        nameEl.style.setProperty('--vf-team-color', team.colors[0]);
        var txt = crestEl.querySelector('.vf-crest-txt');
        // Three letters where the code has them, so "MCI" reads as MCI and not just M.
        txt.textContent = team.code.length > 3 ? team.code.slice(0, 3) : team.code;
        crestEl.style.background = crestBackground(team);
    }

    function renderOdds(locked, m) {
        var match = m || currentMatch();
        if (!el.odds || !match) return;
        var def = MARKETS.filter(function (x) { return x.key === state.market; })[0] || MARKETS[0];
        el.marketTitle.textContent = '> ' + def.title;
        el.marketHint.textContent = (locked || match.phase !== 'bet') ? 'locked' : 'pick an odd';
        var gridClass = 'vf-odds';
        if (def.key === 'goals' && def.lines && def.lines.length > 4) gridClass += ' is-4';
        else if (def.key === 'combo') gridClass += ' is-4';
        else if (def.key === 'cards' || def.key === 'corners') gridClass += ' is-4';
        else if (def.key === 'handball') gridClass += ' is-4';
        else if (def.key === 'score') gridClass += ' is-4';
        else if (def.wide) gridClass += ' is-2';
        el.odds.className = gridClass;
        el.odds.innerHTML = '';

        buildBoard(match).forEach(function (o) {
            var b = document.createElement('button');
            b.type = 'button';
            var sideClass = def.key === 'winner' && o.pick === '1' ? ' vf-team-home-odd' :
                def.key === 'winner' && o.pick === '2' ? ' vf-team-away-odd' : '';
            b.className = 'vf-odd' + sideClass + (isPending(o, match) ? ' is-on' : '');
            if (sideClass) {
                b.style.setProperty('--vf-odd-team-color',
                    o.pick === '1' ? match.home.colors[0] : match.away.colors[0]);
            }
            b.disabled = locked || match.phase !== 'bet';
            b.innerHTML = '<span class="vf-odd-label"></span><span class="vf-odd-val"></span>';
            b.firstChild.textContent = o.label;
            b.lastChild.textContent = o.odds.toFixed(2);
            b.addEventListener('click', function () {
                if (togglePending(o, match)) {
                    b.classList.add('is-on');
                } else {
                    b.classList.remove('is-on');
                }
                renderSlipPop();
                saveGameState(true);
                closeMarketModal(); // Auto-close popup after selection
            });
            el.odds.appendChild(b);
        });
    }

    // Tapping an odd stages it in the slip rather than betting immediately, so a
    // ticket can be built across markets and matches before the stake is taken.
    function togglePending(pick, match) {
        // Remove any existing bet from the same match (one odd per match rule)
        for (var i = state.pending.length - 1; i >= 0; i--) {
            if (state.pending[i].match.id === match.id) {
                state.pending.splice(i, 1);
            }
        }
        // Also check if this exact pick is already there (toggle off)
        var at = -1;
        for (var i = 0; i < state.pending.length; i++) {
            if (state.pending[i].pick === pick.pick && state.pending[i].match.id === match.id) { at = i; break; }
        }
        if (at >= 0) { state.pending.splice(at, 1); return false; }
        if (state.pending.length >= MAX_BETS) { toast('Max ' + MAX_BETS + ' selections', true); return false; }
        state.pending.push({ pick: pick.pick, label: pick.label, odds: pick.odds, match: match });
        return true;
    }

    function pendingKey(p) { return p.match.id + ':' + p.pick; }

    function isPending(pick, match) {
        for (var i = 0; i < state.pending.length; i++) {
            if (state.pending[i].pick === pick.pick && state.pending[i].match.id === match.id) return true;
        }
        return false;
    }

    // One panel drives the whole slip: the staged selections, the badge on the
    // circle button, the stake total and whether PLACE BET is live.
    function renderSlipPop() {
        // Render slip tabs first
        renderSlipTabs();
        
        var stake = parseFloat(el.popStake.value) || 0;

        if (el.popList) {
            el.popList.innerHTML = '';
            
            if (state.slipTab === 'open') {
                // Show ONLY pending selections (not yet placed)
                var hasPending = state.pending.length > 0;

                if (!hasPending) {
                    var none = document.createElement('div');
                    none.className = 'vf-empty';
                    none.textContent = 'no open bets';
                    el.popList.appendChild(none);
                } else {
                    var html = '';
                    // Pending selections (not yet placed)
                    var runOdd = 1;
                    html += state.pending.map(function (p, i) {
                        runOdd *= p.odds;
                        var possibleWin = stake * p.odds;
                        return '<div class="vf-slip-row">' +
                            '<span class="vf-slip-pick">' + p.label + '</span>' +
                            '<span class="vf-slip-odd">' + p.odds.toFixed(2) + '</span>' +
                            '<span class="vf-slip-meta">' + p.match.home.code + ' v ' + p.match.away.code + '</span>' +
                            '<span class="vf-slip-phase-wrap"><span class="vf-slip-phase bet">BET</span></span>' +
                            '<span class="vf-slip-win" title="Accumulated odds">+' + money(possibleWin) + '</span>' +
                            '<button class="vf-slip-x" data-remove="' + i + '" type="button" title="Remove">&times;</button>' +
                        '</div>';
                    }).join('');
                    el.popList.innerHTML = html;
                    
                    // Add click handlers for pending remove buttons
                    el.popList.querySelectorAll('.vf-slip-row .vf-slip-x').forEach(function (btn) {
                        btn.addEventListener('click', function (e) {
                            e.stopPropagation();
                            var i = parseInt(btn.getAttribute('data-remove'), 10);
                            state.pending.splice(i, 1);
                            renderSlipPop();
                            renderOdds(false, currentMatch());
                        });
                    });
                }
                
                // Show stake controls for OPEN tab
                if (el.popStake) el.popStake.style.display = 'block';
                if (el.popPresets) el.popPresets.style.display = 'flex';
                if (el.popConfirm) el.popConfirm.style.display = 'inline-flex';
                if (el.popClear) el.popClear.style.display = 'inline-flex';
                
            } else if (state.slipTab === 'booked') {
                var bookedBets = bookedBetsFromServer.slice();

                if (!bookedBets.length) {
                    var none = document.createElement('div');
                    none.className = 'vf-empty';
                    none.textContent = 'no booked tickets yet';
                    el.popList.appendChild(none);
                } else {
                    var groups = {};
                    bookedBets.forEach(function (bet) {
                        var id = bet.slipId || bet.matchId + ':' + bet.pick;
                        if (!groups[id]) groups[id] = [];
                        groups[id].push(bet);
                    });
                    var bookedGroups = Object.keys(groups).map(function (id) { return groups[id]; });
                    var html = '<div class="vf-slipgroup-head"><span>SLIP</span><span>SELECTION</span><span>MATCH</span><span class="sg-h-win">POT. WIN</span><span class="sg-h-odd">ODD</span></div>';
                    bookedGroups.forEach(function (group, index) {
                        var first = group[0];
                        var combinedOdds = group.reduce(function (total, bet) { return total * bet.odds; }, 1);
                        var potentialWin = first.stake * combinedOdds;
                        var matchLabel = group.length === 1
                            ? first.homeCode + ' v ' + first.awayCode
                            : group.length + ' matches';
                        html += '<div class="vf-slipgroup-row is-booked" data-booked-index="' + index + '" role="button" tabindex="0">' +
                            '<span class="sg-slip">Slip ' + (index + 1) + '</span>' +
                            '<span class="sg-match">' + String(first.label || '') + '<small>stake ' + moneyShort(first.stake) + '</small></span>' +
                            '<span>' + String(matchLabel || '') + '</span>' +
                            '<span class="sg-win">+' + moneyShort(potentialWin) + '</span>' +
                            '<span class="sg-odd">' + combinedOdds.toFixed(2) + '</span>' +
                        '</div>';
                    });
                    el.popList.innerHTML = html;
                    el.popList.querySelectorAll('.vf-slipgroup-row[data-booked-index]').forEach(function (row) {
                        function openBookedSlip() {
                            var index = parseInt(row.getAttribute('data-booked-index'), 10);
                            if (bookedGroups[index]) showSlipDetailModal(bookedGroups[index]);
                        }
                        row.addEventListener('click', openBookedSlip);
                        row.addEventListener('keydown', function (event) {
                            if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openBookedSlip();
                            }
                        });
                    });
                }

                if (el.popStake) el.popStake.style.display = 'none';
                if (el.popPresets) el.popPresets.style.display = 'none';
                if (el.popConfirm) el.popConfirm.style.display = 'none';
                if (el.popClear) el.popClear.style.display = 'none';
            } else if (state.slipTab === 'won' || state.slipTab === 'lost' || state.slipTab === 'history') {
                var bets = state.settledBets.filter(function (h) {
                    return state.slipTab === 'history' || h.status === state.slipTab;
                });
                
                if (bets.length === 0) {
                    var none = document.createElement('div');
                    none.className = 'vf-empty';
                    none.textContent = state.slipTab === 'history' ? 'no bet history yet' : 'no ' + state.slipTab + ' bets yet';
                    el.popList.appendChild(none);
                } else {
                    // Group by slipId
                    var slipGroups = {};
                    bets.forEach(function (h) {
                        var sid = h.slipId || h.id;
                        if (!slipGroups[sid]) slipGroups[sid] = [];
                        slipGroups[sid].push(h);
                    });
                    var html = '';
                    html += '<div class="vf-slipgroup-head">' +
                        '<span>DATE</span><span>SLIP</span><span>MATCH</span><span class="sg-h-win">WIN</span><span class="sg-h-odd">ODD</span>' +
                    '</div>';
                    Object.keys(slipGroups).forEach(function (sid, idx) {
                        var group = slipGroups[sid];
                        var first = group[0];
                        var matchCount = group.length;
                        var totalOdd = group.reduce(function (acc, h) { return acc * h.odds; }, 1);
                        var totalWin = group.reduce(function (total, h) {
                            return total + (h.status === 'won' ? h.stake * h.odds : 0);
                        }, 0);
                        var dateStr = fmtDate(first.createdAt);
                        var matchLabel = matchCount === 1
                            ? (first.homeCode + ' v ' + first.awayCode)
                            : (matchCount + ' matches');
                        var slipNumber = idx + 1;
                        var statusClass = group.every(function (h) { return h.status === 'won'; }) ? 'is-won' : 'is-lost';
                        html += '<div class="vf-slipgroup-row ' + statusClass + '" data-slip-id="' + sid + '">' +
                            '<span class="sg-date">' + dateStr + '</span>' +
                            '<span class="sg-slip">Slip ' + slipNumber + '</span>' +
                            '<span class="sg-match">' + matchLabel + '<small>stake ' + moneyShort(first.stake) + '</small></span>' +
                            '<span class="sg-win">' + (totalWin ? '+' : '') + moneyShort(totalWin) + '</span>' +
                            '<span class="sg-odd">' + totalOdd.toFixed(2) + '</span>' +
                        '</div>';
                    });
                    el.popList.innerHTML = html;
                    
                    // Add click handlers for slip group rows
                    el.popList.querySelectorAll('.vf-slipgroup-row').forEach(function (row) {
                        row.addEventListener('click', function () {
                            var sid = row.getAttribute('data-slip-id');
                            var group = slipGroups[sid];
                            if (group) showSlipDetailModal(group);
                        });
                    });
                }
                
                // Hide stake controls for WON/LOST tabs
                if (el.popStake) el.popStake.style.display = 'none';
                if (el.popPresets) el.popPresets.style.display = 'none';
                if (el.popConfirm) el.popConfirm.style.display = 'none';
                if (el.popClear) el.popClear.style.display = 'none';
            }
        }

        // Update totals for OPEN tab
        var totalStake = stake;
        var totalOdd = state.pending.reduce(function (acc, p) { return acc * p.odds; }, 1);
        var totalReturn = state.pending.length > 1 ? stake * totalOdd : state.pending.reduce(function (a, p) { return a + stake * p.odds; }, 0);
        if (el.popTotal) el.popTotal.textContent = money(totalReturn);
        if (el.popTotalWin) el.popTotalWin.textContent = money(totalReturn);
        if (el.popStakeTotal) el.popStakeTotal.textContent = money(totalStake);
        if (el.popCount) el.popCount.textContent = state.pending.length;
        if (el.popConfirm) el.popConfirm.disabled = state.pending.length === 0 || stake <= 0;
        if (el.circleBadge) {
            var activeCount = state.pending.length;
            if (activeCount) { el.circleBadge.textContent = activeCount; el.circleBadge.hidden = false; }
            else { el.circleBadge.hidden = true; }
        }
    }

    function renderSlipTabs() {
        if (!el.slipTabs) return;
        var tabs = [
            { key: 'open', label: 'OPEN' },
            { key: 'won', label: 'WON' },
            { key: 'lost', label: 'LOST' },
            { key: 'history', label: 'HISTORY' },
            { key: 'booked', label: 'BOOKED' }
        ];
        el.slipTabs.innerHTML = '';
        tabs.forEach(function (t) {
            var btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'vf-slip-tab' + (state.slipTab === t.key ? ' is-on ' + t.key : '');
            btn.textContent = t.label;
            btn.addEventListener('click', function () {
                state.slipTab = t.key;
                renderSlipPop();
            });
            el.slipTabs.appendChild(btn);
        });
    }

    // Bet detail modal - shows details when clicking a slip row
    function showBetDetailModal(bet) {
        var modal = el.modal;
        if (!modal) return;
        var ret = bet.ret || (bet.stake * bet.odds);
        var timeStr = new Date(bet.createdAt || Date.now()).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        var statusLabel = bet.status === 'won' ? 'WON' : (bet.status === 'lost' ? 'LOST' : 'OPEN');
        var statusColor = bet.status === 'won' ? 'var(--vf-accent)' : (bet.status === 'lost' ? 'var(--vf-danger)' : 'var(--vf-accent)');
        
        // Use the existing result modal for bet details
        var match = bet.match || state.matches.find(function(m) { return m.id === bet.matchId; });
        var homeCode = bet.homeCode || (match ? match.home.code : '-');
        var awayCode = bet.awayCode || (match ? match.away.code : '-');
        var leagueCode = bet.leagueCode || (match ? match.leagueCode : '-');
        
        // Build the detail content
        el.modalTableBody.innerHTML =
            '<tr style="text-align:center;"><td colspan="7" style="padding:20px;">' +
                '<div style="font-size:.7rem;font-weight:800;color:var(--vf-accent);margin-bottom:8px;">' + leagueCode + '</div>' +
                '<div style="font-size:.9rem;font-weight:800;text-align:center;">' + homeCode + ' vs ' + awayCode + '</div>' +
                '<div style="font-size:.6rem;color:var(--vf-text-dim);text-align:center;margin-bottom:16px;">' + timeStr + '</div>' +
                '<div style="padding:12px;background:rgba(255,255,255,.05);border-radius:8px;text-align:center;">' +
                    '<div style="font-size:.5rem;color:var(--vf-text-dim);margin-bottom:4px;">SELECTION</div>' +
                    '<div style="font-size:.7rem;font-weight:800;">' + bet.label + ' @ ' + bet.odds.toFixed(2) + '</div>' +
                '</div>' +
                '<div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:12px;">' +
                    '<div style="padding:12px;background:rgba(255,255,255,.05);border-radius:8px;text-align:center;">' +
                        '<div style="font-size:.5rem;color:var(--vf-text-dim);margin-bottom:4px;">STAKE</div>' +
                        '<div style="font-size:.8rem;font-weight:800;color:var(--vf-text);">' + money(bet.stake) + '</div>' +
                    '</div>' +
                    '<div style="padding:12px;background:rgba(255,255,255,.05);border-radius:8px;text-align:center;">' +
                        '<div style="font-size:.5rem;color:var(--vf-text-dim);margin-bottom:4px;">POSSIBLE WIN</div>' +
                        '<div style="font-size:.8rem;font-weight:800;color:' + statusColor + ';">+' + money(ret) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div style="padding:12px;background:rgba(255,255,255,.05);border-radius:8px;text-align:center;margin-top:12px;">' +
                    '<div style="font-size:.5rem;color:var(--vf-text-dim);margin-bottom:4px;">STATUS</div>' +
                    '<div style="font-size:.7rem;font-weight:800;color:' + statusColor + ';">' + statusLabel + '</div>' +
                '</div>' +
            '</td></tr>';
        modal.hidden = false;
    }

    // Slip group detail modal - shows all matches in a slip
    function showSlipDetailModal(bets) {
        var modal = el.betModal;
        var body = el.betModalBody;
        if (!modal || !body) return;
        var first = bets[0];
        var totalOdd = bets.reduce(function (acc, b) { return acc * b.odds; }, 1);
        var allOpen = bets.every(function (bet) { return bet.status === 'open'; });
        var totalWin = allOpen
            ? first.stake * totalOdd
            : bets.reduce(function (total, bet) {
                return total + (bet.status === 'won' ? bet.stake * bet.odds : 0);
            }, 0);
        var timeStr = new Date(first.createdAt || Date.now()).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
        var statusLabel = allOpen ? 'BOOKED' : (bets.every(function (bet) { return bet.status === 'won'; }) ? 'WON' : (bets.some(function (bet) { return bet.status === 'lost'; }) ? 'LOST' : 'OPEN'));
        var statusClass = statusLabel === 'LOST' ? 'danger' : 'accent';
        if (el.betModalTitle) el.betModalTitle.textContent = allOpen ? '> BOOKED_SLIP_DETAILS' : '> BET_DETAILS';
        
        var matchList = bets.map(function (b, i) {
            var hasResult = b.hg !== null && b.hg !== undefined && b.ag !== null && b.ag !== undefined &&
                Number.isFinite(Number(b.hg)) && Number.isFinite(Number(b.ag));
            var result = hasResult
                ? '<span class="vf-match-time">FT ' + b.hg + ' - ' + b.ag + '</span>'
                : '';
            return '<div class="vf-match-item">' +
                '<div class="vf-match-header">' +
                    '<span class="vf-match-num">#' + (i + 1) + '</span>' +
                    '<span class="vf-match-teams">' + b.homeCode + ' v ' + b.awayCode + '</span>' +
                    result +
                '</div>' +
                '<div class="vf-match-selection">' +
                    '<span class="vf-match-market">' + b.label + '</span>' +
                    '<span class="vf-match-odds">@ ' + b.odds.toFixed(2) + '</span>' +
                '</div>' +
            '</div>';
        }).join('');
        
        body.innerHTML =
            '<div class="vf-bet-section">' +
                '<div class="vf-bet-section-title">Bet Summary</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">League</span>' +
                    '<span class="vf-bet-value accent">' + first.leagueCode + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Matches</span>' +
                    '<span class="vf-bet-value">' + bets.length + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Time</span>' +
                    '<span class="vf-bet-value">' + timeStr + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Stake</span>' +
                    '<span class="vf-bet-value">' + money(first.stake) + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Total Odd</span>' +
                    '<span class="vf-bet-value accent">' + totalOdd.toFixed(2) + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Total Win</span>' +
                    '<span class="vf-bet-value ' + statusClass + '">+' + money(totalWin) + '</span>' +
                '</div>' +
                '<div class="vf-bet-row">' +
                    '<span class="vf-bet-label">Status</span>' +
                    '<span class="vf-bet-value ' + statusClass + '">' + statusLabel + '</span>' +
                '</div>' +
            '</div>' +
            '<div class="vf-bet-section">' +
                '<div class="vf-bet-section-title">Match List (' + bets.length + ')</div>' +
                '<div class="vf-match-list">' +
                    matchList +
                '</div>' +
            '</div>';
        modal.hidden = false;
    }

    function renderHistory() {
        if (!el.history) return;
        // The panel is the scoreboard for the round that just finished, so it is
        // scoped to the newest round present rather than a rolling tail: mixing
        // rounds together showed scorelines from two rounds ago with no round of
        // their own, which read as results that did not belong to this round. The
        // league tab then narrows that round to one league, or ALL keeps them all.
        var latest = state.history.length ? state.history[0].round : null;
        var rows = state.history.filter(function (h) { return h.round === latest; });
        if (!state.resultsAll) {
            rows = rows.filter(function (h) { return h.league === state.league.code; });
        }
        el.history.innerHTML = '';
        if (!rows.length) {
            var none = document.createElement('div');
            none.className = 'vf-empty';
            none.textContent = 'no results yet';
            el.history.appendChild(none);
        } else {
            rows.forEach(function (h) {
                var row = document.createElement('div');
                row.className = 'vf-hist-row';
                row.innerHTML = '<span class="vf-hist-name"></span><span class="vf-hist-score"></span><span class="vf-hist-name"></span>';
                row.children[0].textContent = h.home.name;
                row.children[1].textContent = h.hg + ' : ' + h.ag;
                row.children[2].textContent = h.away.name;
                el.history.appendChild(row);
            });
        }
        if (el.histCount) el.histCount.textContent = rows.length;
        if (el.histScope) {
            el.histScope.textContent = state.resultsAll ? 'ALL LEAGUES' : 'THIS LEAGUE';
            el.histScope.className = 'vf-scope' + (state.resultsAll ? ' is-all' : '');
        }
    }

// ============================================================
// RESULT DETAIL MODAL — clean, right-side sliding panel
// ============================================================
function openResultModal() {
    if (!el.modal) return;
    // Start with the current league
    state.modalLeagueIdx = LEAGUES.findIndex(function (lg) { return lg.code === state.league.code; });
    if (state.modalLeagueIdx < 0) state.modalLeagueIdx = 0;
    renderResultModalTable();
    el.modal.hidden = false;
    startModalCycle();
}

function closeResultModal() {
    if (!el.modal) return;
    el.modal.hidden = true;
    stopModalCycle();
}

function startModalCycle() {
    stopModalCycle();
    modalCycleTimerRef = setInterval(function () {
        state.modalLeagueIdx = (state.modalLeagueIdx + 1) % LEAGUES.length;
        renderResultModalTable();
    }, 4000); // Cycle every 4 seconds
}

function stopModalCycle() {
    if (modalCycleTimerRef) {
        clearInterval(modalCycleTimerRef);
        modalCycleTimerRef = null;
    }
}

function renderResultModalTable() {
    if (!el.modalTableBody || !el.modalLeagueBadge) return;
    var lg = LEAGUES[state.modalLeagueIdx];
    el.modalLeagueBadge.textContent = lg.code + ' — ' + lg.name;
    
    // Get results for this league from ALL rounds (most recent first)
    var rows = state.history
        .filter(function (h) { return h.league === lg.code; })
        .sort(function (a, b) { return b.round - a.round; });
    
    el.modalTableBody.innerHTML = '';
    if (!rows.length) {
        var tr = document.createElement('tr');
        tr.innerHTML = '<td colspan="7" class="vf-empty">no results yet</td>';
        el.modalTableBody.appendChild(tr);
        return;
    }
    
    rows.forEach(function (h) {
        var s = h.stats || {};
        var tr = document.createElement('tr');
        tr.innerHTML =
            '<td class="vf-team-cell"><span class="vf-team-dot" style="background:' + h.home.colors[0] + '"></span>' + h.home.name + '</td>' +
            '<td class="vf-score-cell">' + h.hg + ' : ' + h.ag + '</td>' +
            '<td class="vf-team-cell"><span class="vf-team-dot" style="background:' + h.away.colors[0] + '"></span>' + h.away.name + '</td>' +
            '<td class="vf-stat-col stat-yc">' + (s.yellowHome || 0) + ' / ' + (s.yellowAway || 0) + '</td>' +
            '<td class="vf-stat-col stat-rc">' + (s.redHome || 0) + ' / ' + (s.redAway || 0) + '</td>' +
            '<td class="vf-stat-col stat-cnr">' + (s.cornerHome || 0) + ' / ' + (s.cornerAway || 0) + '</td>' +
            '<td class="vf-stat-col stat-hnd">' + (s.handballHome || 0) + ' / ' + (s.handballAway || 0) + '</td>';
        el.modalTableBody.appendChild(tr);
    });
}

    function paintClock(m) {
        var match = m || currentMatch();
        if (!match || !el.selPhase || !el.selClock || !el.selFill) return;
        var left = Math.max(0, match.left || 0);
        var secs = Math.ceil(left);
        var mmss = String(Math.floor(secs / 60)).padStart(2, '0') + ':' + String(secs % 60).padStart(2, '0');

        if (match.phase === 'live') {
            el.selPhase.textContent = 'LIVE';
            el.selPhase.className = 'vf-chip is-live';
            el.selClock.textContent = minuteText(match) + "'";
        } else if (match.phase === 'result') {
            el.selPhase.textContent = 'FULL TIME';
            el.selPhase.className = 'vf-chip is-done';
            el.selClock.textContent = mmss;
        } else {
            el.selPhase.textContent = 'BET';
            el.selPhase.className = 'vf-chip';
            el.selClock.textContent = mmss;
        }
        el.selFill.style.width = (100 - (left / match.total) * 100).toFixed(1) + '%';
    }

    function toast(msg, isErr) {
        el.toast.textContent = msg;
        el.toast.className = 'vf-toast' + (isErr ? ' is-err' : '');
        el.toast.hidden = false;
        if (toastTimer) clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.toast.hidden = true; }, 2600);
    }

    function soundOn() {
        return false;
    }

    function setSoundOn(on) {
        try { localStorage.setItem(SOUND_KEY, on ? 'on' : 'off'); } catch (e) { /* private mode */ }
        state.sound = !!on;
        el.soundBtn.textContent = on ? '\u{1F50A}' : '\u{1F507}';
        el.soundBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }

    function ensureAudio() {
        if (!state.sound) return null;
        var Ctor = window.AudioContext || window.webkitAudioContext;
        if (!Ctor) return null;
        if (!audioCtx) { try { audioCtx = new Ctor(); } catch (e) { return null; } }
        if (audioCtx.state === 'suspended' && audioCtx.resume) audioCtx.resume();
        return audioCtx;
    }

    function tone(freq, offset, dur, type, peak) {
        var ctx = ensureAudio();
        if (!ctx) return;
        var at = ctx.currentTime + offset;
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = type || 'sine';
        osc.frequency.setValueAtTime(freq, at);
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(peak, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(at);
        osc.stop(at + dur + 0.02);
    }

    function whistle() { tone(2200, 0, 0.35, 'sine', 0.14); tone(2600, 0.12, 0.35, 'sine', 0.12); }

    function cheer() {
        var notes = [392, 494, 587, 784];
        for (var i = 0; i < notes.length; i++) tone(notes[i], i * 0.07, 0.24, 'triangle', 0.16);
    }

    // The shared server clock drives every fixture, so every player sees the same
    // phase, score and match minute regardless of when their browser was opened.
    function tickMatches() {
        try {
            if (!el.page || !el.page.isConnected) {
                if (timer) { clearInterval(timer); timer = null; }
                return;
            }

            if (sharedRound) {
                if (Date.now() - lastSharedRoundPoll >= 2500) refreshSharedRound();
                syncSharedRoundClock();
                var elapsed = Number(sharedRound.phaseElapsed) || 0;
                state.matches.forEach(function (m) {
                    syncMatchToSharedClock(m, sharedRound.phase, elapsed, false);
                });
            } else {
                if (sharedRoundBootFailed && Date.now() - lastSharedRoundPoll >= 2500) refreshSharedRound();
                setStatus('waiting for shared match connection…');
            }
            renderMatchList();
            paintClock(currentMatch());
            // Keep the player-specific snapshot in step with the shared fixtures.
            saveGameState();
        } catch (e) { console.warn('tickMatches error:', e); }
    }

    function newRound() {
        try {
            // The popup belongs to the matches that are about to be thrown away.
            if (el.mkmodal) { el.mkmodal.hidden = true; state.marketIdx = -1; marketSig = null; }
            state.round++;
            state.matches = [];
            state.selectedIdx = 0;
            listSig = null;
            marketSig = null;
            state.history = state.history.filter(function (h) { return true; });
            var league = state.league;
            for (var k = 0; k < LEAGUES.length; k++) {
                var roundClubs = shuffledClubs(LEAGUES[k].pool);
                for (var j = 0; j < ROUND_MATCHES; j++) {
                    var m = buildMatch(LEAGUES[k], roundClubs[j * 2], roundClubs[j * 2 + 1]);
                    m.id = state.round + '-' + LEAGUES[k].code + '-' + (j + 1);
                    if (LEAGUES[k].code === league.code) m.isPrimary = true;
                    state.matches.push(m);
                }
            }
            state.league = league;
            state.market = 'winner';
            state.pending = [];
            if (el.ticker) el.ticker.innerHTML = '';
            if (el.feed) el.feed.innerHTML = '';
            if (el.pitchOverlay) el.pitchOverlay.innerHTML = '';
            if (el.feedCount) el.feedCount.textContent = '0';
            if (el.overlay) el.overlay.hidden = true;
            if (el.popup) el.popup.hidden = true;
            for (var i = 0; i < state.matches.length; i++) setMatchPhase(state.matches[i], 'bet', BET_SECONDS);
            if (timer) clearInterval(timer);
            timer = setInterval(tickMatches, 250);
            renderAll();
            setStatus('betting open — round ' + state.round);
            // A new round is the baseline every later snapshot is measured from.
            saveGameState(true);
        } catch (e) { console.warn('newRound error:', e); }
    }

    // Wipes the running round out of memory and off the page, without touching the
    // server. This is the first half of both ways out of a round; whether the
    // stored session survives is the caller's decision.
    function resetLocalSession() {
        // Stop the clock first so no tick fires against the state being cleared.
        if (timer) { clearInterval(timer); timer = null; }
        if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
        if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
        if (modalCycleTimerRef) { clearInterval(modalCycleTimerRef); modalCycleTimerRef = null; }

        state.round = 0;
        state.matches = [];
        state.selectedIdx = 0;
        state.marketIdx = -1;
        state.market = 'winner';
        state.pending = [];
        state.bets = [];
        state.history = [];
        state.feed = [];
        state.settledBets = [];
        bookedBetsFromServer = [];
        listSig = null;
        marketSig = null;
        actLane = 0;

        // Overlays and one-shot panels must not survive into the new session.
        if (el.mkmodal) { el.mkmodal.hidden = true; if (el.mkTabs) el.mkTabs.innerHTML = ''; if (el.mkOdds) el.mkOdds.innerHTML = ''; }
        if (el.popup) el.popup.hidden = true;
        if (el.toast) el.toast.hidden = true;
        if (el.goalFlash) el.goalFlash.hidden = true;
        if (el.goalAnim) el.goalAnim.hidden = true;
        if (el.winCelebration) el.winCelebration.hidden = true;
        if (el.modal) el.modal.hidden = true;
        if (el.ticker) el.ticker.innerHTML = '';
        if (el.feed) el.feed.innerHTML = '';
        if (el.pitchOverlay) el.pitchOverlay.innerHTML = '';
        if (el.matchEvents) el.matchEvents.innerHTML = '';
        if (el.history) el.history.innerHTML = '';
        if (el.matches) el.matches.innerHTML = '';
        if (el.feedCount) el.feedCount.textContent = '0';
        if (el.histCount) el.histCount.textContent = '0';
        if (el.circleBadge) el.circleBadge.hidden = true;
        if (el.popCount2) el.popCount2.textContent = '0';
    }

    // Signing out or switching account is the one thing that ends a session, so this
    // deletes the stored round as well as the in-memory one — otherwise the next
    // player on the device would inherit the previous one's fixtures and slip.
    // A plain reload never comes through here: it reads the stored round back in
    // restoreGameState() and carries on from the second it left off.
    // `leavingUserId` is who is being signed out. It is passed in rather than read
    // from storage, because the shell clears `currentUser` before announcing the
    // logout — by then there is nobody left to look up.
    function resetGameSession(leavingUserId) {
        try {
            // Any resume still in flight belongs to the session being ended.
            bootSeq++;
            // The boot hold belongs to the round that is being thrown away. Left in
            // place it would follow the new round around and silence every save for
            // the rest of the session.
            bootHoldSaves = false;
            clearGameState(leavingUserId);
            // The round going up now is a real one and has to be allowed to save,
            // which is the other half of what clearGameState() just took away.
            stateCleared = false;
            resetLocalSession();
            if (sharedRound) {
                state.round = sharedRound.round - 1;
                sharedRngSeed = sharedRound.seed >>> 0;
            }
            newRound();
            if (sharedRound) {
                applySharedRoundTiming();
                renderAll();
            }
        } catch (e) { console.warn('resetGameSession error:', e); }
    }

    // Sign-in and sign-out have to land on the same fresh session as a reload. The shell
    // dispatches authStateChanged on login, signup and logout, but two of its three
    // logout paths only clear storage and redirect, so the storage event is watched
    // too — it is what fires on those.
    //
    // The storage listener keys off WHO is signed in, not off the key name: the
    // balance writes below and in every other game put `currentUser` back into
    // storage, and resetting the round on a balance change would wipe a live round
    // whenever another tab touched the wallet.
    var authUserId = null;

    function userIdentity() {
        var u = currentUser();
        return u && u.id ? String(u.id) : '';
    }

    function watchAuthChanges() {
        authUserId = userIdentity();
        var onAuthChange = function () {
            var now = userIdentity();
            if (now === authUserId) return;
            // The account being left is the one whose stored round has to go, and it
            // has to be captured before it is overwritten by the incoming identity.
            var leaving = authUserId;
            authUserId = now;
            resetGameSession(leaving);
        };
        window.addEventListener('authStateChanged', onAuthChange);
        window.addEventListener('storage', function (e) {
            if (e.key !== 'currentUser' && e.key !== 'isLoggedIn' && e.key !== 'kasaGamesUser') return;
            onAuthChange();
        });
    }

    function setStatus(t) { if (el.status) el.status.textContent = t; }

    function cache() {
        el.page = $('page-virtual-football');
        el.status = $('vfStatus');
        el.leagues = $('vfLeagues');
        el.matches = $('vfMatches');
        el.listCount = $('vfListCount');
        el.roundTag = $('vfRoundTag');
        el.listTitle = $('vfListTitle');
        el.ticker = $('vfTicker');
        el.selLeague = $('vfSelLeague');
        el.roundId = $('vfRoundId');
        el.homeName = $('vfHomeName');
        el.awayName = $('vfAwayName');
        el.homeCrest = $('vfHomeCrest');
        el.awayCrest = $('vfAwayCrest');
        el.homeOdd = $('vfHomeOdd');
        el.awayOdd = $('vfAwayOdd');
        el.homeGoals = $('vfHomeGoals');
        el.awayGoals = $('vfAwayGoals');
        el.minute = $('vfMinute');
        el.matchEvents = $('vfMatchEvents');
        el.pitchOverlay = $('vfPitchOverlay');
        el.ball = $('vfBall');
        el.goalAnim = $('vfGoalAnim');
        el.goalFlash = $('vfGoalFlash');
        el.selPhase = $('vfSelPhase');
        el.selClock = $('vfSelClock');
        el.selFill = $('vfSelFill');
        el.tabs = $('vfTabs');
        el.marketTitle = $('vfMarketTitle');
        el.marketHint = $('vfMarketHint');
        el.odds = $('vfOdds');
        el.stake = $('vfStake');
        el.popup = $('vfBetOverlay');
        el.popList = $('vfSlipPopList');
        el.popCount = $('vfSlipCount2');
        el.popStake = $('vfOverlayStake');
        el.popTotal = $('vfOverlayTotal');
        el.popConfirm = $('vfOverlayConfirm');
        el.popCancel = $('vfOverlayCancel');
        el.popClear = $('vfPopClear');
        el.popPresets = $('vfPopPresets');
        el.popStakeTotal = $('vfOverlayStakeTotal');
        el.popTotalWin = $('vfOverlayTotalWin');
        el.circleBtn = $('vfSlipCircle');
        el.circleBadge = $('vfCircleBadge');
        el.slipTabs = $('vfSlipTabs');
        el.clubList = $('vfClubList');
        el.clubsTitle = $('vfClubsTitle');
        el.clubsCount = $('vfClubsCount');
        el.feed = $('vfFeed');
        el.feedCount = $('vfFeedCount');
        el.feedScope = $('vfFeedScope');
        el.history = $('vfHistory');
        el.histCount = $('vfHistCount');
        el.histScope = $('vfHistScope');
        el.mkmodal = $('vfMarketModal');
        el.mkBackdrop = $('vfMarketBackdrop');
        el.mkClose = $('vfMarketClose');
        el.mkLeague = $('vfMarketLeague');
        el.mkTeams = $('vfMarketTeams');
        el.mkScore = $('vfMarketScore');
        el.mkTabs = $('vfMarketTabs');
        el.mkOdds = $('vfMarketOdds');
        el.modal = $('vfResultModal');
        el.modalClose = $('vfModalClose');
        el.modalBackdrop = $('vfModalBackdrop');
        el.modalLeagueBadge = $('vfModalLeagueBadge');
        el.modalTableBody = $('vfResultTableBody');
        // Bet/slip detail modal elements
        el.betModal = $('vfBetModal');
        el.betModalBackdrop = $('vfBetModalBackdrop');
        el.betModalClose = $('vfBetModalClose');
        el.betModalBody = $('vfBetModalBody');
        el.betModalTitle = $('vfBetModalTitle');
        el.winCelebration = $('vfWinCelebration');
        el.toast = $('vfToast');
        el.soundBtn = $('vfSoundBtn');
    }

    function init() {
        loadGameRTPSettings();
        cache();
        if (!el.page || !el.stake) return;

        // A reload is NOT a new session. The same fixtures, the same countdown second and
        // the same betslip selection and result tabs have to still be there, so the round
        // is resumed from the server. It only starts for real when the server has
        // nothing stored for this account.
        //
        // Wait for the shared round and saved state before rendering fixtures. Showing
        // a temporary random round here made the rows visibly jump when the real
        // fixtures replaced it.
        var bootId = ++bootSeq;
        resetLocalSession();
        bootHoldSaves = true;
        setStatus('syncing current fixtures…');
        renderLeagues();
        renderClubs();
        if (el.matches) {
            el.matches.innerHTML = '<div class="vf-empty">Loading the current round…</div>';
        }

        fetchSharedRound().then(function () {
            sharedRngSeed = sharedRound.seed >>> 0;
            return fetchGameState();
        }).then(function (resumed) {
            // A reset that landed while the request was in flight (a sign-out, or a
            // navigation away and back) already owns the page; do not resurrect a
            // round underneath it.
            if (bootId !== bootSeq) return;
            bootHoldSaves = false;

            var me = userIdentity();
            console.log('[VF] boot fetch result:', resumed ? ('round ' + resumed.round + ' matches ' + (resumed.matches || []).length) : 'null', 'me:', me);

            if (resumed && resumed.userId && me && resumed.userId !== me) {
                // A round belonging to a different account came back.
                clearGameState();
                // That clear was only about the stale row. The round running on
                // screen is the right one to keep, so it has to be saveable again.
                stateCleared = false;
                resumed = null;
            }

            if (resumed && Number(resumed.round) !== Number(sharedRound.round)) {
                resumed = null;
            }

            if (!resumed) {
                // Nothing stored for this account, or the stored round is from an
                // older shared cycle. Rebuild exactly from the shared round seed.
                sharedRngSeed = sharedRound.seed >>> 0;
                resetLocalSession();
                state.round = sharedRound.round - 1;
                newRound();
                applySharedRoundTiming();
                renderAll();
                loadSettledBets();
                loadBookedBets();
                saveGameState(true);
                console.log('[VF] no server state — shared round', sharedRound.round, 'created');
                return;
            }

            resetLocalSession();
            try {
                restoreGameState(resumed);
                loadSettledBets();
                loadBookedBets();
                console.log('[VF] server state restored — round', state.round, 'matches', state.matches.length);
            } catch (e) {
                console.warn('[VF] restoreGameState failed:', e);
                saveGameState(true);
            }
        }).catch(function (err) {
            if (bootId !== bootSeq) return;
            sharedRoundBootFailed = true;
            bootHoldSaves = false;
            setStatus(sharedRound ? 'loading current fixtures…' : 'waiting for shared match connection…');
            console.warn('[VF] boot fetch error:', err);
            if (sharedRound && !state.matches.length) {
                sharedRngSeed = sharedRound.seed >>> 0;
                state.round = sharedRound.round - 1;
                newRound();
                applySharedRoundTiming();
                renderAll();
                loadSettledBets();
                loadBookedBets();
                saveGameState(true);
            } else if (!timer) {
                timer = setInterval(tickMatches, 250);
            }
        });

        watchAuthChanges();

        try {
            var savedStake = parseFloat(localStorage.getItem(STAKE_KEY));
            if (savedStake > 0) { el.stake.value = savedStake; el.popStake.value = savedStake; }
        } catch (e) { /* private mode */ }

        function rememberStake() {
            var raw = String(el.popStake.value || '').trim();
            if (!raw) { renderSlipPop(); return; }
            var value = parseFloat(raw);
            if (!Number.isFinite(value) || value < 1) { renderSlipPop(); return; }
            try { localStorage.setItem(STAKE_KEY, String(value)); } catch (e) { /* private mode */ }
            renderSlipPop();
            saveGameState(true);
        }
        el.popStake.addEventListener('input', rememberStake);
        el.popStake.addEventListener('change', rememberStake);

        [10, 20, 50, 100, 200].forEach(function (v) {
            var b = document.createElement('button');
            b.type = 'button';
            b.className = 'vf-preset';
            b.textContent = v;
            b.addEventListener('click', function () {
                el.stake.value = v;
                rememberStake();
                renderSlipPop();
            });
            if (el.popPresets) el.popPresets.appendChild(b);
        });

        el.soundBtn.addEventListener('click', function () { setSoundOn(!state.sound); });
        setSoundOn(false);

        // Goal shower and results both open on the tabbed league; these switches
        // widen either one to every league without touching the other.
        el.feedScope.addEventListener('click', function () {
            state.feedAll = !state.feedAll;
            renderFeed();
        });
        el.histScope.addEventListener('click', function () {
            state.resultsAll = !state.resultsAll;
            renderHistory();
        });

        el.popCancel.addEventListener('click', function () { el.popup.hidden = true; });
        el.popClear.addEventListener('click', function () {
            state.pending = [];
            renderSlipPop();
            saveGameState(true);
        });

        el.popConfirm.addEventListener('click', function () {
            if (!sharedRound) {
                toast('Waiting for the shared match connection.', true);
                return;
            }
            var picks = state.pending.slice();
            if (!picks.length) { toast('Pick an odd first', true); return; }
            var stake = parseFloat(el.popStake.value) || 0;
            if (stake <= 0) { toast('Enter a valid stake', true); return; }
            if (picks.length > MAX_BETS) { toast('Max ' + MAX_BETS + ' selections', true); return; }
            el.stake.value = String(stake);

            // Accumulator (multi-bet): one stake for the whole betslip
            // Combined odds = product of all selection odds
            var combinedOdds = picks.reduce(function (acc, p) { return acc * p.odds; }, 1);
            var totalReturn = stake * combinedOdds;
            var user = currentUser();
            if (!user.id) { toast('Log in to place a bet', true); return; }
            if ((parseFloat(user.balance) || 0) < stake) { toast('Insufficient balance', true); return; }
            function commit() {
                var slipId = 'SLIP_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
                var betData = picks.map(function (p) {
                    return {
                        pick: p.pick,
                        label: p.label,
                        odds: p.odds,
                        stake: stake, // single stake for the accumulator
                        matchId: p.match.id,
                        homeCode: p.match.home.code,
                        awayCode: p.match.away.code,
                        leagueCode: p.match.leagueCode,
                        slipId: slipId,
                        isAccumulator: picks.length > 1,
                        combinedOdds: combinedOdds
                    };
                });
                picks.forEach(function (p) { 
                    pushBet(p.pick, p.odds, p.label, stake, p.match, slipId); 
                });
                state.pending = [];
                el.popup.hidden = true;
                renderSlipPop();
                toast('Accumulator placed: ' + picks.length + ' selections @ ' + combinedOdds.toFixed(2));
                // Save bets to server
                saveBetsToServer(betData);
                saveGameState(true);
            }

            if (typeof window.deductStakeFromWallet !== 'function') { commit(); return; }
            window.deductStakeFromWallet(user.id, stake, 'virtual-football', 'Virtual Football').then(function (r) {
                if (!r || !r.success) { toast((r && r.message) || 'Could not take the stake', true); return; }
                commit();
            });
        });

        el.modalClose.addEventListener('click', function () { 
            closeResultModal(); 
            if (el.modal) el.modal.hidden = true; 
        });
        // Click backdrop (outside modal card) to close
        el.modalBackdrop.addEventListener('click', function () { 
            closeResultModal(); 
            if (el.modal) el.modal.hidden = true; 
        });

        // Bet/slip detail modal
        if (el.betModalClose) el.betModalClose.addEventListener('click', function () {
            if (el.betModal) el.betModal.hidden = true;
        });
        if (el.betModalBackdrop) el.betModalBackdrop.addEventListener('click', function () {
            if (el.betModal) el.betModal.hidden = true;
        });

        el.circleBtn.addEventListener('click', function () {
            loadBookedBets();
            loadSettledBets();
            renderSlipPop();
            el.popup.hidden = false;
        });

        // Match market popup: the + on a list row opens it, the close button, the
        // backdrop and Escape all shut it again.
        if (el.mkClose) el.mkClose.addEventListener('click', closeMarketModal);
        if (el.mkBackdrop) el.mkBackdrop.addEventListener('click', closeMarketModal);
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                if (marketOpen()) closeMarketModal();
                else if (el.betModal && !el.betModal.hidden) el.betModal.hidden = true;
            }
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else init();
})();
