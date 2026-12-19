// Sport Prediction - pre-match betting book

(function () {
    'use strict';

    if (window.sportPredictionModuleInitialized) {
        if (window.sportPredictionInit && document.getElementById('page-sport-prediction')) {
            window.sportPredictionInit();
        }
        return;
    }
    window.sportPredictionModuleInitialized = true;

    var STAKE_KEY = 'sp_stake';
    var UI_STATE_KEY = 'sport_prediction_ui_v1';
    var MAX_BETS = 20;
    var HISTORY_MAX = 200;
    var gameRTP = 95;
    var gameProfitMargin = 5;
    var ETHIOPIA_DATE_PARTS_FORMATTER = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    });
    var ETHIOPIAN_CALENDAR_FORMATTER = new Intl.DateTimeFormat('en-ET-u-ca-ethiopic', {
        timeZone: 'Africa/Addis_Ababa',
        day: 'numeric',
        month: 'long',
        year: 'numeric'
    });
    var ETHIOPIA_GREGORIAN_FORMATTER = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
    var ETHIOPIA_TIME_FORMATTER = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });

    function loadGameRTPSettings() {
        fetch('/api/game-rtp/sport-prediction')
            .then(function (res) { return res.json(); })
            .then(function (data) {
                if (data.success && data.settings) {
                    gameRTP = data.settings.rtp || 95;
                    gameProfitMargin = 100 - gameRTP;
                    console.log('🏀 Loaded Sport Prediction RTP: ' + gameRTP + '%, Margin: ' + gameProfitMargin + '%');
                }
            })
            .catch(function (err) { return console.warn('Could not load game RTP settings:', err); });

        // Load Stake Limiter settings
        fetch('/api/sport-own-manage/stake-limiter')
            .then(function (res) { return res.json(); })
            .then(function (data) {
                if (data.success && data.settings) {
                    window.spStakeLimiter = data.settings;
                    console.log('[SPORT] Stake Limiter loaded:', data.settings);
                } else {
                    window.spStakeLimiter = null;
                }
            })
            .catch(function (err) { return console.warn('Could not load stake limiter settings:', err); });

        // Load Cashback Adjuster settings
        fetch('/api/sport-own-manage/cashback-adjuster')
            .then(function (res) { return res.json(); })
            .then(function (data) {
                if (data.success && data.settings) {
                    window.spCashbackAdjuster = data.settings;
                    console.log('[SPORT] Cashback Adjuster loaded:', data.settings);
                } else {
                    window.spCashbackAdjuster = null;
                }
            })
            .catch(function (err) { return console.warn('Could not load cashback adjuster settings:', err); });
    }

    function getRTPMultiplier() { return gameRTP / 100; }

    function hashCode(s) {
        var h = 0;
        for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return h;
    }

    var NEUTRAL = ['#334155', '#94a3b8', 'solid'];

    function makeClub(code, name, primary, secondary, kit) {
        var h = hashCode(code);
        return {
            code: code,
            name: name,
            rating: 60 + (h % 20),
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
        ])},
        { code: 'HIST', name: 'History', pool: [], isHistory: true }
    ];

    var MARKETS = [
        { key: 'winner',   title: '1X2',            short: '1X2',  wide: false },
        { key: 'chance',   title: 'DOUBLE CHANCE',  short: 'DC',   wide: false },
        { key: 'goals',    title: 'OVER/UNDER',     short: 'O/U',  wide: true,  lines: [0.5,1.5,2.5,3.5,4.5,5.5,6.5,7.0] },
        { key: 'combo',    title: 'COMBO DC+GOALS', short: 'CMB',  wide: true },
        { key: 'cards',    title: 'CARDS',          short: 'CRD',  wide: true,  lines: [1.5,2.5,3.5,4.5,5.5] },
        { key: 'corners',  title: 'CORNERS',        short: 'CNR',  wide: true,  lines: [5.5,6.5,7.5,8.5,9.5,10.5] },
        { key: 'handball', title: 'HANDBALL',       short: 'HND',  wide: true,  lines: [1.5,2.5,3.5] },
        { key: 'btts',     title: 'BOTH TEAMS TO SCORE', short: 'BTTS', wide: false },
        { key: 'score',    title: 'CORRECT SCORE',  short: 'CS',   wide: true }
    ];

    var MKT_TABS = [
        { key: 'winner', label: '1X2' },
        { key: 'chance', label: 'DC' },
        { key: 'goals',  label: 'O/U' },
        { key: 'btts',   label: 'BTTS' },
        { key: 'score',  label: 'CS' },
        { key: 'cards',  label: 'CRD' },
        { key: 'corners',label: 'CNR' },
        { key: 'combo',  label: 'CMB' }
    ];

    var MARGIN = 1.08;
    var MIN_ODDS = 1.01;
    var MAX_G = 6;
    var GRID = [];

    var state = {
        market: 'winner',
        marketTab: 'winner',
        matches: [],
        promotions: [],
        selectedIdx: 0,
        league: null,
        pending: [],
        history: [],
        settledBets: [],
        modalOpen: false,
        slipTab: 'open',
        checkBetTab: 'all',
        sideTab: 'football',
        selectedLeague: null,
        selectedSport: null,
        selectedMatchId: null,
        stadiumMatchId: null,
        dateFilter: 'all',
        searchQuery: '',
        scorerFilter: 'all',
        modalMatchId: null,
        expandedMatchId: null,
        expandedMarketFilter: 'ALL'
    };
    var oddsAnimationTimers = Object.create(null);

    var el = {};
    var toastTimer = null;
    var initializedRoot = null;
    var matchPromoTimer = null;
    var matchPromoIndex = 0;
    var sportPromoTimer = null;
    var sportPromoResetTimer = null;
    var sportPromoIndex = 0;
    var sportPromoResetToken = 0;
    var sportPromoResizeTimer = null;
    var sportPromoResizeHandler = null;
    var unreadMatchesStorageKey = 'sport_match_unread_v1';
    var bookingInProgress = false;
    var cashoutInProgress = Object.create(null);
    var cashoutPreviewRequestId = 0;
    var cashoutPreviewRetryTimer = null;
    var pendingCashout = null;
    var betHistoryError = '';
    var bookingRequestId = null;
    var bookingRequestFingerprint = '';
    var bookingPaperId = null;
    var modalStack = [];
    var bodyScrollStyles = null;
    var mqlMobile = window.matchMedia('(max-width: 900px)');

    function lockBodyScroll() {
        if (bodyScrollStyles) return;
        var elements = [
            document.documentElement,
            document.body,
            $('spMain'),
            $('spSidebar'),
            $('spRightbar')
        ].filter(Boolean);
        bodyScrollStyles = elements.map(function (element) {
            return { element: element, overflow: element.style.overflow };
        });
        bodyScrollStyles.forEach(function (style) {
            style.element.style.overflow = 'hidden';
        });
    }

    function unlockBodyScroll() {
        if (!bodyScrollStyles) return;
        bodyScrollStyles.forEach(function (style) {
            style.element.style.overflow = style.overflow;
        });
        bodyScrollStyles = null;
    }

    function openTrackedModal(type) {
        if (modalStack.indexOf(type) >= 0) return;
        if (modalStack.length === 0) lockBodyScroll();
        modalStack.push(type);
    }

    function closeTrackedModal(type) {
        var index = modalStack.indexOf(type);
        if (index >= 0) modalStack.splice(index, 1);
        if (modalStack.length === 0) unlockBodyScroll();
    }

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
        var d = new Date(ts);
        if (!Number.isFinite(d.getTime())) return '—';
        var mon = d.toLocaleString('en-US', { month: 'short' });
        var day = d.getDate();
        var hh = d.getHours();
        var mm = d.getMinutes();
        mm = mm < 10 ? '0' + mm : mm;
        return mon + ' ' + day + ' ' + hh + ':' + mm;
    }

    function getEthiopianDateKey(ts) {
        var date = new Date(ts);
        if (!Number.isFinite(date.getTime())) return '';
        var parts = ETHIOPIA_DATE_PARTS_FORMATTER.formatToParts(date);
        var values = {};
        parts.forEach(function (part) {
            if (part.type !== 'literal') values[part.type] = part.value;
        });
        return values.year + '-' + values.month + '-' + values.day;
    }

    function getEthiopianDateRange(filter) {
        var todayKey = getEthiopianDateKey(new Date());
        var parts = todayKey.split('-').map(Number);
        var today = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
        var start;
        var end;
        function key(date) {
            return date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0') +
                '-' + String(date.getUTCDate()).padStart(2, '0');
        }
        if (filter === 'today') {
            start = today;
            end = new Date(today);
            end.setUTCDate(end.getUTCDate() + 1);
        } else if (filter === 'tomorrow') {
            start = new Date(today);
            start.setUTCDate(start.getUTCDate() + 1);
            end = new Date(start);
            end.setUTCDate(end.getUTCDate() + 1);
        } else if (filter === 'week') {
            start = new Date(today);
            start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
            end = new Date(start);
            end.setUTCDate(end.getUTCDate() + 7);
        } else {
            start = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
            end = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 1));
        }
        return { start: key(start), end: key(end) };
    }

    function getKickoffCalendarDisplay(ts) {
        var date = new Date(ts);
        if (!Number.isFinite(date.getTime())) return null;
        var gregorian = ETHIOPIA_GREGORIAN_FORMATTER.format(date);
        var ethiopian = ETHIOPIAN_CALENDAR_FORMATTER.format(date);
        var time = ETHIOPIA_TIME_FORMATTER.format(date).replace(/\b(am|pm)\b/i, function (period) {
            return period.toUpperCase();
        });
        return { gregorian: gregorian, ethiopian: ethiopian, time: time };
    }

    function fmtKickoff(ts) {
        var parts = getKickoffCalendarDisplay(ts);
        return parts
            ? 'Gregorian: ' + parts.gregorian + ' · Ethiopian: ' + parts.ethiopian + ' · ' + parts.time + ' EAT'
            : 'Date/time unavailable';
    }

    function fmtTimeShort(ts) {
        var d = new Date(ts);
        if (!Number.isFinite(d.getTime())) return '—';
        return ETHIOPIA_TIME_FORMATTER.format(d).replace(/\b(am|pm)\b/i, function (period) {
            return period.toUpperCase();
        }) + ' EAT';
    }

    function rand() {
        if (window.crypto && window.crypto.getRandomValues) {
            var a = new Uint32Array(1);
            window.crypto.getRandomValues(a);
            return a[0] / 4294967296;
        }
        return Math.random();
    }

    function randInt(lo, hi) { return lo + Math.floor(rand() * (hi - lo + 1)); }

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

    function price(p) { return Math.max(MIN_ODDS, Math.round((1 / (p * MARGIN)) * 100) / 100); }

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
        var throwInHome = poisson(clamp(18 + d * 5, 8, 30));
        var throwInAway = poisson(clamp(18 - d * 5, 8, 30));
        var goalKickHome = poisson(clamp(12 + d * 3, 4, 20));
        var goalKickAway = poisson(clamp(12 - d * 3, 4, 20));
        var gkSavesHome = poisson(clamp(3.5 + d * 1.5, 1, 8));
        var gkSavesAway = poisson(clamp(3.5 - d * 1.5, 1, 8));
        var targetShotHome = poisson(clamp(5.5 + d * 2, 2, 12));
        var targetShotAway = poisson(clamp(5.5 - d * 2, 2, 12));
        var offsideHome = poisson(clamp(2.2 + d * 1.2, 0.5, 6));
        var offsideAway = poisson(clamp(2.2 - d * 1.2, 0.5, 6));
        return {
            yellowHome: yellowHome, yellowAway: yellowAway,
            redHome: redHome, redAway: redAway,
            cornerHome: cornerHome, cornerAway: cornerAway,
            handballHome: handballHome, handballAway: handballAway,
            throwInHome: throwInHome, throwInAway: throwInAway,
            goalKickHome: goalKickHome, goalKickAway: goalKickAway,
            gkSavesHome: gkSavesHome, gkSavesAway: gkSavesAway,
            targetShotHome: targetShotHome, targetShotAway: targetShotAway,
            offsideHome: offsideHome, offsideAway: offsideAway
        };
    }

    var SCORE_GRID = [
        [1,0],[0,0],[0,1],[1,1],[2,0],[0,2],[2,1],[1,2],[2,2],[3,0],[0,3],[3,1],[1,3],
        [3,2],[2,3],[3,3],[4,0],[0,4],[4,1],[1,4],[4,2],[2,4],[5,0],[0,5],[5,1],[1,5],
        [5,2],[2,5],[6,0],[0,6],[6,1],[1,6],[6,2],[2,6],[7,0],[0,7],[7,1],[1,7],
        [7,2],[2,7],[8,0],[0,8],[8,1],[1,8],[8,2],[2,8],[8,3],[3,8],[4,3],[3,4]
    ];

    function poissonCdf(mean, threshold) {
        var sum = 0, k = 0;
        var L = Math.exp(-mean);
        var p = 1;
        while (k < threshold && p > 1e-9) { k++; p *= mean / k; sum += p; }
        return Math.min(0.95, Math.max(0.05, sum));
    }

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
                var picks = SCORE_GRID.map(function (s) {
                    return { pick: s[0] + '-' + s[1], label: s[0] + ' - ' + s[1], odds: safePrice(cell(s[0], s[1])) };
                });
                return picks;
            }
            case 'throwins': {
                var totalTI = (s.throwInHome||0) + (s.throwInAway||0);
                var tiLines = [20.5,25.5,30.5,35.5,40.5,45.5,50.5];
                var tiPicks = [];
                tiLines.forEach(function(ln){
                    tiPicks.push({ pick: 'TIU'+ln, label: 'THROW-IN U '+ln, odds: price(totalTI < ln ? 0.75 : 0.25) });
                    tiPicks.push({ pick: 'TIO'+ln, label: 'THROW-IN O '+ln, odds: price(totalTI >= ln ? 0.75 : 0.25) });
                });
                return tiPicks.slice(0,10);
            }
            case 'goalkicks': {
                var totalGK = (s.goalKickHome||0) + (s.goalKickAway||0);
                var gkLines = [12.5,15.5,18.5,21.5,24.5,27.5];
                var gkPicks = [];
                gkLines.forEach(function(ln){
                    gkPicks.push({ pick: 'GKU'+ln, label: 'GOAL KICK U '+ln, odds: price(totalGK < ln ? 0.75 : 0.25) });
                    gkPicks.push({ pick: 'GKO'+ln, label: 'GOAL KICK O '+ln, odds: price(totalGK >= ln ? 0.75 : 0.25) });
                });
                return gkPicks.slice(0,10);
            }
            case 'gksaves': {
                var totalGS = (s.gkSavesHome||0) + (s.gkSavesAway||0);
                var gsLines = [3.5,4.5,5.5,6.5,7.5];
                var gsPicks = [];
                gsLines.forEach(function(ln){
                    gsPicks.push({ pick: 'GSU'+ln, label: 'GK SAVES U '+ln, odds: price(totalGS < ln ? 0.75 : 0.25) });
                    gsPicks.push({ pick: 'GSO'+ln, label: 'GK SAVES O '+ln, odds: price(totalGS >= ln ? 0.75 : 0.25) });
                });
                return gsPicks;
            }
            case 'targetshots': {
                var totalTS = (s.targetShotHome||0) + (s.targetShotAway||0);
                var tsLines = [5.5,7.5,9.5,11.5,13.5];
                var tsPicks = [];
                tsLines.forEach(function(ln){
                    tsPicks.push({ pick: 'TSU'+ln, label: 'TARGET SHOT U '+ln, odds: price(totalTS < ln ? 0.75 : 0.25) });
                    tsPicks.push({ pick: 'TSO'+ln, label: 'TARGET SHOT O '+ln, odds: price(totalTS >= ln ? 0.75 : 0.25) });
                });
                return tsPicks.slice(0,8);
            }
            case 'offsides': {
                var totalOS = (s.offsideHome||0) + (s.offsideAway||0);
                var osLines = [2.5,3.5,4.5,5.5,6.5];
                var osPicks = [];
                osLines.forEach(function(ln){
                    osPicks.push({ pick: 'OSU'+ln, label: 'OFFSIDE U '+ln, odds: price(totalOS < ln ? 0.75 : 0.25) });
                    osPicks.push({ pick: 'OSO'+ln, label: 'OFFSIDE O '+ln, odds: price(totalOS >= ln ? 0.75 : 0.25) });
                });
                return osPicks;
            }
            default:
                return [
                    { pick: '1', label: '1  ' + m.home.code, odds: price(b.home) },
                    { pick: 'X', label: 'X  DRAW', odds: price(b.draw) },
                    { pick: '2', label: '2  ' + m.away.code, odds: price(b.away) }
                ];
        }
    }

    function currentMatch() { return state.matches[state.selectedIdx] || state.matches[0]; }

    function isPendingSelection(matchId, market, pick) {
        return state.pending.some(function (selection) {
            return String(selection.match.id) === String(matchId) &&
                String(selection.market || 'winner') === String(market || 'winner') &&
                String(selection.pick) === String(pick);
        });
    }

    // ==================== RENDERING ====================

    function getUnreadStorageKey() {
        var user = currentUser();
        return unreadMatchesStorageKey + '_' + (user && user.id ? String(user.id) : 'guest');
    }

    function loadSeenMatches() {
        try {
            var stored = localStorage.getItem(getUnreadStorageKey());
            var parsed = stored ? JSON.parse(stored) : {};
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (error) {
            console.warn('[SPORT] Could not load unread match state:', error);
            return {};
        }
    }

    function saveSeenMatches(seenMatches) {
        try {
            localStorage.setItem(getUnreadStorageKey(), JSON.stringify(seenMatches));
        } catch (error) {
            console.warn('[SPORT] Could not save unread match state:', error);
        }
    }

    function getMatchUpdateSignature(match) {
        var odds = (match.odds || []).map(function (odd) {
            return [
                odd.market_key,
                odd.pick_key,
                odd.odds_value,
                Number(odd.is_active) !== 0
            ];
        }).sort(function (a, b) {
            return JSON.stringify(a).localeCompare(JSON.stringify(b));
        });
        return JSON.stringify([
            match.kickoff,
            match.status,
            match.phase,
            match.publishedAt,
            match.settledAt,
            match.winner,
            match.home && match.home.name,
            match.away && match.away.name,
            match.homeScore,
            match.awayScore,
            match.home && match.home.logoUrl,
            match.away && match.away.logoUrl,
            odds
        ]);
    }

    function getSideTabMatches(side) {
        var now = new Date();
        return state.matches.filter(function (match) {
            if (state.selectedSport && (match.sport || 'football') !== state.selectedSport) return false;
            if (side === 'in-play') return isLiveMatch(match);
            if (side === 'today') {
                return getEthiopianDateKey(match.kickoff) === getEthiopianDateKey(now);
            }
            if (side === 'upcoming') {
                var kickoffUpcoming = new Date(match.kickoff);
                return Number.isFinite(kickoffUpcoming.getTime()) && kickoffUpcoming > now;
            }
            if (side === 'popular') return ['EPL', 'UCL', 'WCD'].indexOf(match.leagueCode) >= 0;
            if (side === 'football') return !state.selectedLeague || match.leagueCode === state.selectedLeague;
            return false;
        });
    }

    function isLiveMatch(match) {
        var status = String(match.status || '').toLowerCase().replace(/[_\s]+/g, '-');
        var phase = String(match.phase || '').toLowerCase().replace(/[_\s]+/g, '-');
        var terminalStates = [
            'finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time',
            'cancelled', 'canceled', 'abandoned', 'postponed'
        ];
        if (terminalStates.indexOf(status) >= 0 || terminalStates.indexOf(phase) >= 0) return false;
        if (['live', 'in-play', 'playing'].indexOf(status) >= 0 ||
            ['live', 'in-play', 'playing'].indexOf(phase) >= 0) return true;

        var kickoffTime = new Date(match.kickoff).getTime();
        return Number.isFinite(kickoffTime) && kickoffTime <= Date.now() &&
            ['', 'scheduled', 'published'].indexOf(status) >= 0;
    }

    function updateUnreadMatchBadges() {
        var sideNav = $('spSideNav');
        if (!sideNav) return;
        var seenMatches = loadSeenMatches();
        ['in-play', 'today', 'upcoming', 'popular', 'football'].forEach(function (side) {
            var seenForSide = seenMatches[side] || {};
            var unreadCount = getSideTabMatches(side).filter(function (match) {
                return seenForSide[String(match.id)] !== getMatchUpdateSignature(match);
            }).length;
            var badge = sideNav.querySelector('[data-unread-badge="' + side + '"]');
            if (!badge) return;
            badge.textContent = unreadCount > 99 ? '99+' : String(unreadCount);
            badge.hidden = unreadCount === 0;
            badge.setAttribute('aria-label', unreadCount + ' unread match updates');
        });
    }

    function markSideTabMatchesRead(side) {
        var seenMatches = loadSeenMatches();
        var seenForSide = seenMatches[side] || {};
        getSideTabMatches(side).forEach(function (match) {
            seenForSide[String(match.id)] = getMatchUpdateSignature(match);
        });
        seenMatches[side] = seenForSide;
        saveSeenMatches(seenMatches);
        updateUnreadMatchBadges();
    }

    function renderSidebar() {
        // Side nav tabs
        var sideNav = $('spSideNav');
        if (sideNav) {
            var tabs = sideNav.querySelectorAll('.sp-side-tab');
            tabs.forEach(function (t) {
                var side = t.getAttribute('data-side');
                t.classList.toggle('is-on', side === state.sideTab);
            });
        }
        var mobileShortcuts = $('spMobileShortcuts');
        if (mobileShortcuts) {
            mobileShortcuts.querySelectorAll('[data-side]').forEach(function (tab) {
                tab.classList.toggle('is-on', tab.getAttribute('data-side') === state.sideTab);
            });
        }
        updateUnreadMatchBadges();
        // League filters visibility
        var footballSub = $('spFootballSub');
        if (footballSub) footballSub.hidden = state.sideTab !== 'football' && state.sideTab !== 'in-play';
        var sportPage = $('page-sport-prediction');
        if (sportPage) {
            sportPage.style.setProperty('--sp-mobile-nav-height', '48px');
        }

        // Sport categories reflect only the sports that have published fixtures,
        // so the list stays in step with whatever the admin has published.
        var sportLabels = {
            football: 'Football', basketball: 'Basketball', tennis: 'Tennis',
            mma: 'MMA / Fighting', handball: 'Handball', 'ice-hockey': 'Ice Hockey',
            volleyball: 'Volleyball'
        };
        var sportIcons = {
            football: '⚽', basketball: '🏀', tennis: '🎾', mma: '🥊',
            handball: '🤾', 'ice-hockey': '🏒', volleyball: '🏐'
        };
        var sports = {};
        state.matches.forEach(function (match) {
            var key = match.sport || 'football';
            sports[key] = sportLabels[key] || key.charAt(0).toUpperCase() + key.slice(1);
        });
        if (state.selectedSport && !sports[state.selectedSport]) state.selectedSport = null;
        var sportTabs = $('spSportSubList');
        if (sportTabs) {
            var sportKeys = Object.keys(sports).sort(function (a, b) {
                return sports[a].localeCompare(sports[b]);
            });
            sportTabs.innerHTML = '<button class="sp-sub-tab' + (!state.selectedSport ? ' is-on' : '') +
                '" data-sport="" type="button"><span class="sp-sport-icon" aria-hidden="true">▦</span><span>All sports</span></button>' +
                sportKeys.map(function (key) {
                    return '<button class="sp-sub-tab' + (key === state.selectedSport ? ' is-on' : '') +
                        '" data-sport="' + escapeMatchText(key) + '" type="button">' +
                        '<span class="sp-sport-icon" aria-hidden="true">' + (sportIcons[key] || '🏅') + '</span><span>' +
                        escapeMatchText(sports[key]) + '</span></button>';
                }).join('');
        }

        // League filters reflect only leagues with published fixtures in the
        // currently selected sport.
        var subTabs = $('spLeagueSubList');
        if (subTabs) {
            var leagues = {};
            state.matches.forEach(function (match) {
                if (state.selectedSport && (match.sport || 'football') !== state.selectedSport) return;
                if (match.leagueCode) {
                    leagues[match.leagueCode] = match.leagueName || match.leagueCode;
                }
            });
            if (state.selectedLeague && !leagues[state.selectedLeague]) state.selectedLeague = null;
            var leagueCodes = Object.keys(leagues).sort(function (a, b) {
                return leagues[a].localeCompare(leagues[b]);
            });
            subTabs.innerHTML = '<button class="sp-sub-tab' + (!state.selectedLeague ? ' is-on' : '') +
                '" data-league="" type="button">All leagues</button>' +
                leagueCodes.map(function (code) {
                    return '<button class="sp-sub-tab' + (code === state.selectedLeague ? ' is-on' : '') +
                        '" data-league="' + escapeMatchText(code) + '" type="button">' +
                        escapeMatchText(leagues[code]) + '</button>';
                }).join('');
        }
        // Update stats
        if ($('spSideMatchCount')) $('spSideMatchCount').textContent = state.matches.length;
        if ($('spSideLeagueCount')) $('spSideLeagueCount').textContent = Object.keys(state.matches.reduce(function (counts, match) {
            if (match.leagueCode) counts[match.leagueCode] = true;
            return counts;
        }, {})).length;
        if ($('spSideSelCount')) $('spSideSelCount').textContent = state.pending.length;
    }

    function matchOdds(match, marketKey) {
        return (match.odds || []).filter(function (odd) {
            return odd.market_key === marketKey && Number(odd.is_active) !== 0 &&
                Number.isFinite(Number(odd.odds_value)) && Number(odd.odds_value) > 1;
        });
    }

    function normalizeMarketPick(value) {
        return String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    }

    function getWinnerPickClass(match, marketKey, pick, label) {
        if (marketKey !== 'winner') return '';
        var values = [normalizeMarketPick(pick), normalizeMarketPick(label)];
        var homeValues = ['1', 'HOME', match.home.code, match.home.name].map(normalizeMarketPick);
        var awayValues = ['2', 'AWAY', match.away.code, match.away.name].map(normalizeMarketPick);
        if (values.some(function (value) { return homeValues.indexOf(value) >= 0; })) {
            return ' sp-team-odd-home';
        }
        if (values.some(function (value) { return awayValues.indexOf(value) >= 0; })) {
            return ' sp-team-odd-away';
        }
        return '';
    }

    function formatOdds(value) {
        var odds = Number(value);
        return Number.isFinite(odds) && odds > 1 ? odds.toFixed(2) : '—';
    }

    function escapeMatchText(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character];
        });
    }

    function getUiStateKey() {
        var user = currentUser();
        return UI_STATE_KEY + ':' + (user && user.id ? String(user.id) : 'guest');
    }

    function persistUiState() {
        var saved = {
            pending: state.pending.slice(0, MAX_BETS).map(function (selection) {
                return {
                    match: {
                        id: selection.match.id,
                        leagueCode: selection.match.leagueCode,
                        leagueName: selection.match.leagueName,
                        kickoff: selection.match.kickoff,
                        home: selection.match.home,
                        away: selection.match.away
                    },
                    market: selection.market,
                    pick: selection.pick,
                    label: selection.label,
                    odds: selection.odds,
                    stake: selection.stake
                };
            }),
            history: state.history.slice(-HISTORY_MAX),
            sideTab: state.sideTab,
            selectedLeague: state.selectedLeague,
            selectedSport: state.selectedSport,
            dateFilter: state.dateFilter,
            slipTab: state.slipTab,
            stake: el.stake ? el.stake.value : null,
            updatedAt: Date.now()
        };
        try {
            localStorage.setItem(getUiStateKey(), JSON.stringify(saved));
        } catch (error) {
            console.warn('[SPORT] Could not save page state:', error);
        }
    }

    function restoreUiState() {
        try {
            var raw = localStorage.getItem(getUiStateKey());
            var saved = raw ? JSON.parse(raw) : {};
            if (!saved || typeof saved !== 'object') saved = {};
            state.pending = Array.isArray(saved.pending) ? saved.pending.slice(0, MAX_BETS).filter(function (item) {
                return item && item.match && item.match.id != null && Number(item.odds) > 1;
            }) : [];
            state.history = Array.isArray(saved.history) ? saved.history.slice(-HISTORY_MAX) : [];
            if (['today', 'upcoming', 'popular', 'football'].indexOf(saved.sideTab) >= 0) {
                state.sideTab = saved.sideTab;
            }
            state.selectedLeague = typeof saved.selectedLeague === 'string' ? saved.selectedLeague : null;
            state.selectedSport = typeof saved.selectedSport === 'string' && saved.selectedSport ? saved.selectedSport : null;
            if (['all', 'today', 'tomorrow', 'week', 'month'].indexOf(saved.dateFilter) >= 0) {
                state.dateFilter = saved.dateFilter;
            }
            if (['open', 'won', 'lost', 'history'].indexOf(saved.slipTab) >= 0) {
                state.slipTab = saved.slipTab;
            }
            var stake = Number(saved.stake);
            if (Number.isFinite(stake) && stake > 0) {
                if (el.stake) el.stake.value = stake;
                if (el.overlayStake) el.overlayStake.value = stake;
            } else {
                try {
                    var savedStake = Number(localStorage.getItem(STAKE_KEY));
                    if (Number.isFinite(savedStake) && savedStake > 0) {
                        if (el.stake) el.stake.value = savedStake;
                        if (el.overlayStake) el.overlayStake.value = savedStake;
                    }
                } catch (error) {
                    console.warn('[SPORT] Could not restore stake:', error);
                }
            }
        } catch (error) {
            console.warn('[SPORT] Could not restore saved page state:', error);
        }
    }

    function renderMatchPromotion() {
        var track = $('spMatchPromoTrack');
        if (!track) return;
        if (!state.matches.length) {
            track.innerHTML = '<div class="sp-promo-empty">No published matches available.</div>';
            return;
        }

        matchPromoIndex = matchPromoIndex % state.matches.length;
        var match = state.matches[matchPromoIndex];
        var odds = matchOdds(match, 'winner');
        function findOdd(keys, labels) {
            return odds.find(function (odd) {
                var pickKey = String(odd.pick_key || '').toUpperCase();
                var pickLabel = String(odd.pick_label || '').toUpperCase();
                return keys.indexOf(pickKey) >= 0 || labels.indexOf(pickLabel) >= 0;
            });
        }
        function teamMarkup(team, side) {
            var teamName = team.name || team.code || (side === 'home' ? 'Home' : 'Away');
            var initials = String(teamName).split(/\s+/).filter(Boolean).slice(0, 2)
                .map(function (part) { return part.charAt(0); }).join('').toUpperCase();
            var logoUrl = team.logoUrl || (team.code
                ? '/api/sport-own-manage/club-logo/' + encodeURIComponent(team.code) + '.svg'
                : '');
            return '<div class="sp-promo-team sp-promo-team-' + side + '">' +
                '<span class="sp-promo-crest-fallback" aria-hidden="true">' + escapeMatchText(initials) + '</span>' +
                (logoUrl ? '<img class="sp-promo-crest" src="' + escapeMatchText(logoUrl) +
                    '" alt="" aria-hidden="true">' : '') +
                '<span class="sp-promo-team-name">' + escapeMatchText(teamName) + '</span>' +
                '</div>';
        }
        function oddButton(odd, keys, labels, displayLabel) {
            var selectedOdd = odd || findOdd(keys, labels);
            var pick = selectedOdd ? selectedOdd.pick_key : keys[0];
            var label = selectedOdd ? (selectedOdd.pick_label || displayLabel) : displayLabel;
            var isSelected = isPendingSelection(match.id, 'winner', pick);
            return '<button class="sp-promo-odd sp-odd-cell' + (isSelected ? ' is-on' : '') + '" aria-pressed="' + isSelected + '" data-match-id="' + escapeMatchText(match.id) +
                '" data-market="winner" data-pick="' + escapeMatchText(pick) + '" data-label="' +
                escapeMatchText(label) + '" data-odds="' + (selectedOdd ? Number(selectedOdd.odds_value) : '') +
                '" type="button"' + (selectedOdd ? '' : ' disabled') + '>' +
                '<span class="sp-odd-cell-label">' + escapeMatchText(displayLabel) + '</span>' +
                '<span class="sp-odd-cell-val">' + (selectedOdd ? formatOdds(selectedOdd.odds_value) : '—') + '</span>' +
                '</button>';
        }
        var homeOdd = findOdd(['1', 'HOME'], ['HOME', '1']);
        var drawOdd = findOdd(['X', 'DRAW'], ['DRAW', 'X']);
        var awayOdd = findOdd(['2', 'AWAY'], ['AWAY', '2']);
        track.innerHTML =
            '<div class="sp-promo-slide">' +
                '<div class="sp-promo-match-info">' +
                    '<span class="sp-promo-league">' + escapeMatchText(match.leagueName || match.leagueCode || 'PUBLISHED MATCH') + '</span>' +
                    '<div class="sp-promo-teams">' +
                        teamMarkup(match.home, 'home') +
                        '<span class="sp-promo-versus">VS</span>' +
                        teamMarkup(match.away, 'away') +
                    '</div>' +
                '</div>' +
                '<div class="sp-promo-odds" aria-label="Home, draw and away odds">' +
                    oddButton(homeOdd, ['1', 'HOME'], ['HOME', '1'], 'HOME') +
                    oddButton(drawOdd, ['X', 'DRAW'], ['DRAW', 'X'], 'DRAW') +
                    oddButton(awayOdd, ['2', 'AWAY'], ['AWAY', '2'], 'AWAY') +
                '</div>' +
                '<span class="sp-promo-position">' + (matchPromoIndex + 1) + ' / ' + state.matches.length + '</span>' +
            '</div>';
        Array.prototype.forEach.call(track.querySelectorAll('.sp-promo-crest'), function (image) {
            image.addEventListener('error', function () { image.hidden = true; }, { once: true });
        });
    }

    function safePromotionLink(value) {
        var link = String(value || '').trim();
        return /^https?:\/\/[^\s]+$/i.test(link) || /^\/(?!\/)[^\s]*$/.test(link) || /^#[^\s]*$/.test(link)
            ? link
            : '';
    }

    function safePromotionImage(value) {
        var image = String(value || '').trim();
        return /^https?:\/\/[^\s]+$/i.test(image) ||
            /^\/(?!\/)[^\s]*$/.test(image) ||
            /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(image)
            ? image
            : '';
    }

    function sportPromotionsPerView() {
        return window.matchMedia('(max-width: 900px)').matches ? 2 : 4;
    }

    function sportPromotionCloneCount() {
        return Math.min(sportPromotionsPerView(), state.promotions.length);
    }

    function getSportPromotionImages(promotion) {
        var images = promotion.images;
        if (typeof images === 'string') {
            try {
                images = JSON.parse(images);
            } catch (error) {
                console.error('[SPORT] Could not parse promotion image list:', promotion.id, error);
                images = [];
            }
        }
        var safeImages = Array.isArray(images)
            ? images.map(safePromotionImage).filter(Boolean).slice(0, 5)
            : [];
        if (safeImages.length) return safeImages;
        var legacyImage = safePromotionImage(promotion.image);
        return legacyImage ? [legacyImage] : [];
    }

    function renderPromotionSliderPosition(index) {
        var track = $('spCampaignPromoTrack');
        if (!track || state.promotions.length <= sportPromotionsPerView()) return;
        var cloneCount = sportPromotionCloneCount();
        var target = track.children[cloneCount + index];
        if (!target) return;
        track.scrollTo({ left: target.offsetLeft, behavior: 'smooth' });
    }

    function stepSportPromotion(direction) {
        var track = $('spCampaignPromoTrack');
        if (!track || state.promotions.length <= sportPromotionsPerView()) return;
        if (sportPromoResetTimer) window.clearTimeout(sportPromoResetTimer);
        sportPromoResetTimer = null;
        sportPromoResetToken += 1;
        var token = sportPromoResetToken;
        var targetIndex = sportPromoIndex + direction;
        var cloneCount = sportPromotionCloneCount();
        var targetCard = track.children[cloneCount + targetIndex];
        if (!targetCard) return;
        track.scrollTo({ left: targetCard.offsetLeft, behavior: 'smooth' });
        sportPromoIndex = (targetIndex + state.promotions.length) % state.promotions.length;
        sportPromoResetTimer = window.setTimeout(function () {
            if (token !== sportPromoResetToken) return;
            var actualCard = track.children[cloneCount + sportPromoIndex];
            if (!actualCard) return;
            track.style.scrollBehavior = 'auto';
            track.scrollLeft = actualCard.offsetLeft;
            window.requestAnimationFrame(function () {
                track.style.scrollBehavior = '';
            });
        }, 500);
    }

    function renderSportPromotion() {
        var section = $('spCampaignPromoSection');
        var track = $('spCampaignPromoTrack');
        if (!section || !track) return;
        if (sportPromoResetTimer) window.clearTimeout(sportPromoResetTimer);
        sportPromoResetTimer = null;
        sportPromoResetToken += 1;
        var promotions = state.promotions || [];
        if (!promotions.length) {
            section.hidden = true;
            track.style.width = '100%';
            track.innerHTML = '';
            if ($('spCampaignPromoPrev')) $('spCampaignPromoPrev').hidden = true;
            if ($('spCampaignPromoNext')) $('spCampaignPromoNext').hidden = true;
            return;
        }
        var validPromotions = promotions.filter(function (promotion) {
            var images = getSportPromotionImages(promotion);
            if (images.length) return true;
            console.warn('[SPORT] Skipping promotion without a valid banner image:', promotion.id);
            return false;
        });
        if (validPromotions.length !== promotions.length) {
            state.promotions = validPromotions;
            promotions = validPromotions;
        }
        if (!promotions.length) {
            section.hidden = true;
            track.style.width = '100%';
            track.innerHTML = '';
            if ($('spCampaignPromoPrev')) $('spCampaignPromoPrev').hidden = true;
            if ($('spCampaignPromoNext')) $('spCampaignPromoNext').hidden = true;
            return;
        }
        var renderPromotionCard = function (promotion, isDuplicate) {
            var images = getSportPromotionImages(promotion);
            var imageLink = safePromotionLink(promotion.image_link);
            var buttonLink = safePromotionLink(promotion.button_link) || '/index.html#/sport-prediction';
            var externalImageLink = /^https?:\/\//i.test(imageLink);
            var externalButtonLink = /^https?:\/\//i.test(buttonLink);
            var imageMarkup = images.map(function (image) {
                var img = '<img src="' + escapeMatchText(image) + '" alt="' +
                    (isDuplicate ? '' : escapeMatchText(promotion.title || 'Featured promotion')) + '"' +
                    (isDuplicate ? ' tabindex="-1"' : '') + '>';
                if (!imageLink) return '<span class="sp-campaign-image-wrap">' + img + '</span>';
                return '<a class="sp-campaign-image-link" href="' + escapeMatchText(imageLink) + '"' +
                    (externalImageLink ? ' target="_blank" rel="noopener noreferrer"' : '') +
                    (isDuplicate ? ' tabindex="-1"' : '') + '>' + img + '</a>';
            }).join('');
            return '<article class="sp-campaign-card" data-promotion-id="' + escapeMatchText(promotion.id) + '"' +
                (isDuplicate ? ' aria-hidden="true"' : '') + '>' +
                '<div class="sp-campaign-media"><div class="sp-campaign-image-set">' + imageMarkup + '</div></div>' +
                '<div class="sp-campaign-copy">' +
                    '<h3>' + escapeMatchText(promotion.title || 'Featured promotion') + '</h3>' +
                    (promotion.message ? '<p>' + escapeMatchText(promotion.message) + '</p>' : '') +
                    '<a class="sp-campaign-play" href="' + escapeMatchText(buttonLink) + '"' +
                        (externalButtonLink ? ' target="_blank" rel="noopener noreferrer"' : '') +
                        (isDuplicate ? ' tabindex="-1"' : '') + '>' +
                        escapeMatchText(String(promotion.button_text || 'VIEW SPORT MATCHES').trim() || 'VIEW SPORT MATCHES') +
                    '</a>' +
                '</div>' +
            '</article>';
        };
        var cloneCount = Math.min(sportPromotionsPerView(), promotions.length);
        var shouldLoop = promotions.length > sportPromotionsPerView();
        var leadingCards = promotions.slice(-cloneCount).map(function (promotion) {
            return renderPromotionCard(promotion, true);
        });
        var promotionCards = promotions.map(function (promotion) {
            return renderPromotionCard(promotion, false);
        });
        if (shouldLoop) {
            promotionCards = leadingCards.concat(promotionCards, promotions.slice(0, cloneCount).map(function (promotion) {
                return renderPromotionCard(promotion, true);
            }));
        }
        section.hidden = false;
        track.style.width = '';
        track.scrollLeft = 0;
        track.dataset.promoCount = String(promotions.length);
        track.classList.toggle('has-multiple-promotions', shouldLoop);
        track.innerHTML = promotionCards.join('');
        var previousButton = $('spCampaignPromoPrev');
        var nextButton = $('spCampaignPromoNext');
        if (previousButton) previousButton.hidden = !shouldLoop;
        if (nextButton) nextButton.hidden = !shouldLoop;
        sportPromoIndex = 0;
        if (shouldLoop) {
            renderPromotionSliderPosition(0);
        } else {
            track.style.scrollBehavior = 'auto';
            track.scrollLeft = 0;
            track.style.scrollBehavior = '';
        }
        Array.prototype.forEach.call(track.querySelectorAll('.sp-campaign-card:not([aria-hidden="true"]) img'), function (bannerImage) {
            bannerImage.addEventListener('error', function () {
                var failedImage = bannerImage.getAttribute('src');
                var card = bannerImage.closest('.sp-campaign-card');
                var promotion = promotions.find(function (item) {
                    return String(item.id) === String(card && card.dataset.promotionId);
                });
                if (!promotion) return;
                console.error('[SPORT] Could not load promotion banner image:', promotion.id);
                var remainingImages = getSportPromotionImages(promotion).filter(function (item) {
                    return item !== failedImage;
                });
                if (remainingImages.length) {
                    promotion.images = remainingImages;
                    promotion.image = remainingImages[0];
                } else {
                    state.promotions = state.promotions.filter(function (item) { return item !== promotion; });
                }
                renderSportPromotion();
            }, { once: true });
        });
    }

    function loadSportPromotions() {
        fetch('/api/promotions?type=sport-match')
            .then(function (response) {
                if (!response.ok) throw new Error('HTTP ' + response.status);
                return response.json();
            })
            .then(function (data) {
                if (!data.success || !Array.isArray(data.data)) {
                    throw new Error(data.error || 'Invalid promotions response');
                }
                state.promotions = data.data;
                renderSportPromotion();
                renderStadiumMatches();
            })
            .catch(function (error) {
                console.error('[SPORT] Could not load active promotions:', error);
                state.promotions = [];
                renderSportPromotion();
                renderStadiumMatches();
            });
    }

    function renderCenterMatches() {
        var container = $('spMatchGroups');
        if (!container) return;
        var filtered = getFilteredMatches();
        var filterButtons = document.querySelectorAll('#spDateFilters [data-filter]');
        Array.prototype.forEach.call(filterButtons, function (button) {
            button.classList.toggle('is-on', button.getAttribute('data-filter') === state.dateFilter);
        });
        
        // Update status with filtered count
        var selectedSearchMatch = state.selectedMatchId && state.matches.find(function (match) {
            return String(match.id) === String(state.selectedMatchId);
        });
        var filterLabel = selectedSearchMatch
            ? 'search result — ' + selectedSearchMatch.home.code + ' vs ' + selectedSearchMatch.away.code
            : state.dateFilter !== 'all' ? state.dateFilter :
                         state.sideTab === 'today' ? 'today' : 
                         state.sideTab === 'upcoming' ? 'upcoming' :
                         state.sideTab === 'popular' ? 'popular' :
                         state.sideTab === 'football' ? (state.selectedLeague || 'all leagues') : 'all';
        setStatus(filterLabel + ' — ' + filtered.length + ' fixture' + (filtered.length !== 1 ? 's' : ''));
        
        // Group by league
        var groups = {};
        filtered.forEach(function (m) {
            if (!groups[m.leagueCode]) groups[m.leagueCode] = { name: m.leagueName, matches: [] };
            groups[m.leagueCode].matches.push(m);
        });
        
        // Sort leagues alphabetically
        var sortedCodes = Object.keys(groups).sort();
        
        var html = '';
        sortedCodes.forEach(function (code) {
            var grp = groups[code];
            var matchCount = grp.matches.length;
            html += '<div class="sp-league-group">' +
                '<div class="sp-league-group-head">' +
                    '<div style="display:flex;align-items:center;gap:8px;flex:1;min-width:0;">' +
                        '<span class="sp-league-group-name">' + escapeMatchText(grp.name) + '</span>' +
                        '<span class="sp-league-group-badge">' + matchCount + ' MATCH' + (matchCount !== 1 ? 'ES' : '') + '</span>' +
                    '</div>' +
                    '<button class="sp-league-group-toggle" data-league="' + escapeMatchText(code) + '" type="button" aria-label="Toggle">-</button>' +
                '</div>' +
                '<div class="sp-odds-board-head">' +
                    '<span>MATCH</span><span>HOME</span><span>DRAW</span><span>AWAY</span><span>1X</span><span>X2</span>' +
                '</div>' +
                '<div class="sp-match-rows">';
            grp.matches.forEach(function (m) {
                html += renderCenterMatchRow(m);
            });
            html += '</div></div>';
        });
        if (Object.keys(groups).length === 0) {
            html = '<div class="sp-empty">' +
                '<div style="font-size:1.2rem;margin-bottom:8px;">⚽</div>' +
                '<div>no matches found</div>' +
                '<div style="font-size:.55rem;margin-top:4px;">try adjusting your filters</div>' +
            '</div>';
        }
        container.innerHTML = html;
    }

    function renderCenterMatchRow(m) {
        var timeStr = fmtTimeShort(m.kickoff);
        var dateStr = fmtKickoff(m.kickoff);
        var hasPending = state.pending.some(function (p) { return p.match.id === m.id; });
        var winnerOdds = matchOdds(m, 'winner');
        var chanceOdds = matchOdds(m, 'chance');
        
        // Determine match status and countdown
        var kickoffTime = new Date(m.kickoff).getTime();
        var validKickoff = Number.isFinite(kickoffTime);
        var now = Date.now();
        var status = String(m.status || '').toLowerCase();
        var phase = String(m.phase || '').toLowerCase();
        var terminalStatuses = ['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full_time', 'full-time',
            'cancelled', 'canceled', 'abandoned', 'postponed'];
        var isTerminal = terminalStatuses.indexOf(status) >= 0 || terminalStatuses.indexOf(phase) >= 0;
        var isLive = !isTerminal && isLiveMatch(m);
        var isPre = !isLive && !isTerminal && validKickoff && kickoffTime > now &&
            (status === 'scheduled' || status === 'published' || !status);
        var countdown = '';
        var phaseClass = isLive ? 'live' : isPre ? 'bet' : isTerminal ? 'done' : 'unknown';
        var terminalKey = terminalStatuses.indexOf(status) >= 0 ? status : phase;
        var phaseLabel = isLive ? 'LIVE' : isPre ? 'PRE' :
            terminalKey === 'cancelled' || terminalKey === 'canceled' ? 'CANCELLED' :
            terminalKey === 'postponed' ? 'POSTPONED' :
            terminalKey === 'abandoned' ? 'ABANDONED' :
            isTerminal ? 'FIN' :
            status === 'suspended' || phase === 'suspended' ? 'SUSP' : '—';
        var liveBettingEnabled = m.liveBettingEnabled === true || Number(m.liveBettingEnabled) === 1;
        var marketSuspended = m.marketSuspended === true || Number(m.marketSuspended) === 1;
        var bettingLocked = isTerminal || marketSuspended || (isLive && !liveBettingEnabled);
        if (marketSuspended && isLive) phaseLabel = 'SUSP';
        
        if (isPre) {
            var diff = kickoffTime - now;
            var days = Math.floor(diff / (1000 * 60 * 60 * 24));
            var hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
            var minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
            if (days > 0) countdown = days + 'd ' + hours + 'h';
            else if (hours > 0) countdown = hours + 'h ' + minutes + 'm';
            else countdown = minutes + 'm';
        }
        
        function pickOdd(odds, pick) {
            return odds.find(function (odd) { return odd.pick_key === pick; });
        }
        function renderOddCell(market, pick, label, odd) {
            var value = odd ? formatOdds(odd.odds_value) : '—';
            var disabled = odd ? '' : ' disabled';
            var liveDisabled = bettingLocked ? ' disabled' : '';
            var isSelected = isPendingSelection(m.id, market, pick);
            var direction = odd && (odd.odds_direction === 'up' || odd.odds_direction === 'down')
                ? odd.odds_direction : '';
            var changedClass = odd && (Number(odd.is_auto_adjusted) === 1 ||
                (odd.previous_odds_value != null && Number.isFinite(Number(odd.previous_odds_value)) &&
                    Math.abs(Number(odd.previous_odds_value) - Number(odd.odds_value)) >= 0.005))
                ? ' is-changed' : '';
            var teamClass = getWinnerPickClass(m, market, odd ? odd.pick_key : pick, odd ? odd.pick_label : label);
            return '<button class="sp-odd-cell' + teamClass + (bettingLocked ? ' is-locked' : '') + (isSelected ? ' is-on' : '') + changedClass + (direction ? ' sp-odds-moving sp-odds-moving-' + direction : '') + '" aria-pressed="' + isSelected + '" data-match-id="' + escapeMatchText(m.id) + '" data-market="' + escapeMatchText(market) +
                '" data-pick="' + escapeMatchText(pick) + '" data-label="' + escapeMatchText(odd ? (odd.pick_label || label) : label) +
                '" data-odds="' + (odd ? Number(odd.odds_value) : '') + '" type="button"' + disabled + liveDisabled + '>' +
                '<span class="sp-odd-cell-label">' + label + (changedClass ? ' <small>CHANGED</small>' : '') +
                '</span><span class="sp-odd-cell-val">' + value +
                (direction ? '<i class="sp-odds-direction ' + direction + '" aria-label="Odds ' +
                    (direction === 'up' ? 'increased' : 'decreased') + '">' +
                    (direction === 'up' ? '↑' : '↓') + '</i>' : '') +
                '</span></button>';
        }
        var rowClass = hasPending ? ' is-sel' : '';
        var availableMarkets = [];
        (m.odds || []).forEach(function (odd) {
            if (Number(odd.is_active) === 0 || !odd.market_key ||
                !Number.isFinite(Number(odd.odds_value)) || Number(odd.odds_value) <= 1 ||
                availableMarkets.some(function (item) { return item.key === odd.market_key; })) return;
            var definition = MARKETS.find(function (item) { return item.key === odd.market_key; });
            availableMarkets.push({
                key: odd.market_key,
                label: definition ? (definition.title || definition.label || definition.key) :
                    String(odd.market_key).replace(/[_-]+/g, ' ').toUpperCase()
            });
        });
        availableMarkets.sort(function (a, b) {
            var aIndex = MARKETS.findIndex(function (item) { return item.key === a.key; });
            var bIndex = MARKETS.findIndex(function (item) { return item.key === b.key; });
            return (aIndex < 0 ? MARKETS.length : aIndex) - (bIndex < 0 ? MARKETS.length : bIndex);
        });
        var expanded = String(state.expandedMatchId) === String(m.id);
        var marketFilters = '';
        var marketMarkup = '';
        if (expanded) {
            marketFilters = '<div class="sp-inline-market-filters" role="group" aria-label="Filter markets">' +
                '<button class="sp-inline-market-filter' + (state.expandedMarketFilter === 'ALL' ? ' is-on' : '') +
                    '" type="button" data-sp-market-filter="ALL" aria-pressed="' +
                    String(state.expandedMarketFilter === 'ALL') + '">ALL <span>' + availableMarkets.length + '</span></button>' +
                availableMarkets.map(function (market) {
                    var active = state.expandedMarketFilter === market.key;
                    return '<button class="sp-inline-market-filter' + (active ? ' is-on' : '') +
                        '" type="button" data-sp-market-filter="' + escapeMatchText(market.key) +
                        '" aria-pressed="' + String(active) + '">' + escapeMatchText(market.label) + '</button>';
                }).join('') + '</div>';
            var visibleMarkets = state.expandedMarketFilter === 'ALL'
                ? availableMarkets
                : availableMarkets.filter(function (market) { return market.key === state.expandedMarketFilter; });
            marketMarkup = visibleMarkets.map(function (market) {
                var picks = matchOdds(m, market.key);
                if (market.key === 'winner' || market.key === 'chance') {
                    var order = market.key === 'winner'
                        ? { '1': 0, HOME: 0, X: 1, DRAW: 1, '2': 2, AWAY: 2 }
                        : { '1X': 0, '12': 1, X2: 2 };
                    picks.sort(function (a, b) {
                        var aKey = String(a.pick_key || a.pick_label || '').toUpperCase();
                        var bKey = String(b.pick_key || b.pick_label || '').toUpperCase();
                        var aRank = Object.prototype.hasOwnProperty.call(order, aKey) ? order[aKey] : 99;
                        var bRank = Object.prototype.hasOwnProperty.call(order, bKey) ? order[bKey] : 99;
                        return aRank - bRank;
                    });
                }
                return '<section class="sp-inline-market">' +
                    '<h3 class="sp-inline-market-title">' + escapeMatchText(market.label) + '</h3>' +
                    '<div class="sp-inline-market-odds">' + picks.map(function (odd) {
                        var pick = escapeMatchText(odd.pick_key);
                        var label = escapeMatchText(odd.pick_label || odd.pick_key);
                        var selected = isPendingSelection(m.id, market.key, odd.pick_key);
                        var teamClass = getWinnerPickClass(m, market.key, odd.pick_key, odd.pick_label);
                        var changed = Number(odd.is_auto_adjusted) === 1 ||
                            (odd.previous_odds_value != null && Number.isFinite(Number(odd.previous_odds_value)) &&
                                Math.abs(Number(odd.previous_odds_value) - Number(odd.odds_value)) >= 0.005);
                        var direction = odd.odds_direction === 'up' || odd.odds_direction === 'down'
                            ? odd.odds_direction : '';
                        return '<button class="sp-odd-cell' + teamClass + (bettingLocked ? ' is-locked' : '') +
                            (selected ? ' is-on' : '') + (changed ? ' is-changed' : '') +
                            (direction ? ' sp-odds-moving sp-odds-moving-' + direction : '') +
                            '" aria-pressed="' + selected + '" data-match-id="' + escapeMatchText(m.id) +
                            '" data-market="' + escapeMatchText(market.key) + '" data-pick="' + pick +
                            '" data-label="' + label + '" data-odds="' + Number(odd.odds_value) +
                            '" type="button"' + (bettingLocked ? ' disabled' : '') + '><span class="sp-odd-cell-label">' +
                            label + (changed ? ' <small>CHANGED</small>' : '') +
                            '</span><span class="sp-odd-cell-val">' + formatOdds(odd.odds_value) +
                            (direction ? '<i class="sp-odds-direction ' + direction + '" aria-label="Odds ' +
                                (direction === 'up' ? 'increased' : 'decreased') + '">' +
                                (direction === 'up' ? '↑' : '↓') + '</i>' : '') +
                            '</span></button>';
                    }).join('') + '</div></section>';
            }).join('');
        }

        return '<div class="sp-match-row' + rowClass + (isLive ? ' is-live' : '') +
            (expanded ? ' is-expanded' : '') + '" data-match-id="' + escapeMatchText(m.id) +
            '" aria-expanded="' + String(expanded) + '">' +
            '<div class="sp-match-cell">' +
                '<div style="display:flex;align-items:center;gap:6px;margin-bottom:2px;">' +
                '<span class="sp-match-teams"><span class="sp-team-name-home">' +
                    escapeMatchText(m.home.name) + '</span><span class="sp-team-versus"> vs </span><span class="sp-team-name-away">' +
                    escapeMatchText(m.away.name) + '</span></span>' +
                '</div>' +
                '<div style="display:flex;align-items:center;gap:6px;">' +
                    '<span class="sp-match-time">' + escapeMatchText(dateStr) + '</span>' +
                    (countdown ? '<span class="sp-match-countdown">' + escapeMatchText(countdown) + '</span>' : '') +
                    '<span class="sp-match-phase ' + phaseClass + '">' + phaseLabel + '</span>' +
                '</div>' +
            '</div>' +
            renderOddCell('winner', '1', '1', pickOdd(winnerOdds, '1')) +
            renderOddCell('winner', 'X', 'X', pickOdd(winnerOdds, 'X')) +
            renderOddCell('winner', '2', '2', pickOdd(winnerOdds, '2')) +
            renderOddCell('chance', '1X', '1X', pickOdd(chanceOdds, '1X')) +
            renderOddCell('chance', 'X2', 'X2', pickOdd(chanceOdds, 'X2')) +
            '<div class="sp-match-markets"' + (expanded ? '' : ' hidden') + '>' +
                (availableMarkets.length
                    ? marketFilters + '<div class="sp-inline-market-list">' + marketMarkup + '</div>'
                    : '<div class="sp-empty">No published odds are available for this match.</div>') +
                '<button class="sp-inline-market-close" type="button" data-sp-close-match="' +
                    escapeMatchText(m.id) + '" aria-label="Close markets for this match">Close markets</button>' +
            '</div>' +
        '</div>';
    }

    function getFilteredMatches() {
        var query = (state.searchQuery || '').toLowerCase().trim();
        return state.matches.filter(function (m) {
            if (state.selectedMatchId && String(m.id) !== String(state.selectedMatchId)) return false;
            // Sport category filter (football / basketball / mma ...)
            if (state.selectedSport && (m.sport || 'football') !== state.selectedSport) return false;
            // Side tab filter
            if (state.sideTab === 'today') {
                var d = new Date(m.kickoff);
                if (!Number.isFinite(d.getTime())) return false;
                var now = new Date();
                return getEthiopianDateKey(d) === getEthiopianDateKey(now);
            } else if (state.sideTab === 'upcoming') {
                var upcoming = new Date(m.kickoff);
                return Number.isFinite(upcoming.getTime()) && upcoming > new Date();
            } else if (state.sideTab === 'popular') {
                return ['EPL', 'UCL', 'WCD'].indexOf(m.leagueCode) >= 0;
            } else if (state.sideTab === 'in-play') {
                return isLiveMatch(m) && (!state.selectedLeague || m.leagueCode === state.selectedLeague);
            } else if (state.sideTab === 'football') {
                if (state.selectedLeague) return m.leagueCode === state.selectedLeague;
                return true;
            }
            return true;
        }).filter(function (m) {
            if (state.dateFilter !== 'all') {
                var kickoffDateKey = getEthiopianDateKey(m.kickoff);
                var range = getEthiopianDateRange(state.dateFilter);
                if (!kickoffDateKey || kickoffDateKey < range.start || kickoffDateKey >= range.end) return false;
            }
            if (!query) return true;
            return String(m.home && (m.home.name || m.home.code) || '').toLowerCase().indexOf(query) >= 0 ||
                   String(m.away && (m.away.name || m.away.code) || '').toLowerCase().indexOf(query) >= 0 ||
                   String(m.leagueName || '').toLowerCase().indexOf(query) >= 0;
        });
    }

    function renderRightBar() {
        renderBooking();
        renderSlip();
        renderWinners();
        renderDock();
    }

    function getSlipTabBets(tab) {
        return state.history.filter(function (bet) {
            return tab === 'history' ? bet.status !== 'open' : bet.status === tab;
        });
    }

    function renderSlipArchiveMarkup(bets) {
        if (!bets.length) {
            return '';
        }

        var groups = {};
        bets.forEach(function (bet) {
            var slipId = bet.slipId || bet.id;
            if (!groups[slipId]) groups[slipId] = [];
            groups[slipId].push(bet);
        });

        return Object.keys(groups).reverse().map(function (slipId, index) {
            var group = groups[slipId];
            var first = group[0];
            var slipStatus = String(first.status || 'open').toLowerCase();
            var totalOdds = Number(first.totalOdds) || group.reduce(function (total, bet) {
                return total * (Number(bet.odds) || 1);
            }, 1);
            var payout = first.status === 'won'
                ? (Number(first.ret) || Number(first.potentialWin) || Number(first.stake) * totalOdds)
                : first.status === 'open'
                    ? (Number(first.potentialWin) || Number(first.stake) * totalOdds)
                    : slipStatus === 'cashed_out' ? (Number(first.cashoutPaid) || Number(first.ret) || 0) : 0;
            var slipStatusLabel = slipStatus === 'cashed_out' ? 'CASHED OUT' : slipStatus.toUpperCase();
            var cashoutPaid = Number(first.cashoutPaid) || 0;
            var hasLiveSelection = slipStatus === 'open' && group.some(function (bet) {
                return bet.selectionStatus === 'open' && isLiveMatch({
                    status: bet.matchStatus,
                    phase: bet.matchPhase,
                    kickoff: bet.kickoff
                });
            });
            if (hasLiveSelection) slipStatusLabel = 'LIVE';
            var legs = group.map(function (bet) {
                var hasResult = bet.resultPickKey != null && bet.resultPickKey !== '';
                var selectionStatus = String(bet.selectionStatus || bet.status).toLowerCase();
                var won = hasResult ? String(bet.pick) === String(bet.resultPickKey) : selectionStatus === 'won';
                var lost = hasResult ? !won : selectionStatus === 'lost';
                var result = won ? 'WON' : lost ? 'LOST' : 'OPEN';
                var match = state.matches.find(function (item) { return String(item.id) === String(bet.matchId); });
                var snapshot = formatBetMatchSnapshot(match, bet);
                return '<div class="sp-slip-archive-leg">' +
                    '<span class="sp-slip-archive-match">' + escapeMatchText(bet.homeCode) + ' vs ' + escapeMatchText(bet.awayCode) + '</span>' +
                    '<span class="sp-slip-archive-pick">' + escapeMatchText(bet.market ? bet.market + ' · ' + bet.pick : bet.pick) + '</span>' +
                    '<span class="sp-slip-archive-odd">@ ' + (Number(bet.odds) || 0).toFixed(2) + '</span>' +
                    (snapshot ? '<span class="sp-slip-archive-score">' + escapeMatchText(snapshot) + '</span>' : '') +
                    '<span class="sp-slip-archive-result' + (won ? ' is-won' : lost ? ' is-lost' : '') + '">' + escapeMatchText(result) + '</span>' +
                '</div>';
            }).join('');
            return '<article class="sp-slip-archive-card is-' + escapeMatchText(slipStatus) + '">' +
                '<div class="sp-slip-archive-head"><strong>Slip ' + (index + 1) + '</strong><span class="sp-slip-archive-status is-' +
                    escapeMatchText(slipStatus) + '">' + escapeMatchText(slipStatusLabel) + '</span><span>' + escapeMatchText(fmtDate(first.createdAt)) + '</span></div>' +
                '<div class="sp-slip-archive-summary"><span>Stake ' + moneyShort(first.stake) + '</span><span>Odds ' + totalOdds.toFixed(2) + '</span><strong>' +
                    (payout ? '+' + moneyShort(payout) + ' ETB' : '0.00 ETB') + '</strong></div>' +
                (cashoutPaid > 0 ? '<div class="sp-slip-cashout-paid">Cash-out paid: ' + moneyShort(cashoutPaid) + ' ETB</div>' : '') +
                '<div class="sp-slip-archive-legs">' + legs + '</div>' +
                (hasLiveSelection ? '<button class="sp-cashout-button" type="button" data-cashout-slip="' +
                    escapeMatchText(first.slipId || first.id) + '">CASH OUT</button>' : '') +
            '</article>';
        }).join('');
    }

    function renderCheckBet() {
        var tabs = $('spCheckBetTabs');
        var list = $('spCheckBetList');
        var status = $('spCheckBetStatus');
        if (!tabs || !list || !status) return;
        var filters = [
            { key: 'all', label: 'ALL' },
            { key: 'open', label: 'OPEN' },
            { key: 'won', label: 'WON' },
            { key: 'lost', label: 'LOST' },
            { key: 'cashed_out', label: 'CASHED OUT' }
        ];
        tabs.innerHTML = filters.map(function (filter) {
            var slips = {};
            state.history.forEach(function (bet) {
                var id = bet.slipId || bet.id;
                if (filter.key === 'all' || bet.status === filter.key) slips[id] = true;
            });
            var count = Object.keys(slips).length;
            return '<button class="sp-check-bet-tab' + (state.checkBetTab === filter.key ? ' is-on' : '') +
                '" type="button" role="tab" aria-selected="' + (state.checkBetTab === filter.key) +
                '" data-check-bet-tab="' + filter.key + '">' + filter.label + '<span>' + count + '</span></button>';
        }).join('');
        if (!getPlayerSessionToken()) {
            status.textContent = 'Sign in to your player account to check your booked bets.';
            list.innerHTML = '<div class="sp-empty">Your private bet history appears here after you sign in.</div>';
            return;
        }
        if (betHistoryError) {
            status.textContent = betHistoryError;
            list.innerHTML = '<div class="sp-empty">Could not load your booked bets. Use Refresh to try again.</div>';
            return;
        }
        status.textContent = '';
        var bets = state.checkBetTab === 'all'
            ? state.history
            : state.history.filter(function (bet) { return bet.status === state.checkBetTab; });
        list.innerHTML = bets.length
            ? renderSlipArchiveMarkup(bets)
            : '<div class="sp-empty">No ' + escapeMatchText(state.checkBetTab) + ' booked slips yet.</div>';
    }

    function refreshCheckBetHistory() {
        var list = $('spCheckBetList');
        var status = $('spCheckBetStatus');
        if (!getPlayerSessionToken()) {
            renderCheckBet();
            return;
        }
        betHistoryError = '';
        if (status) status.textContent = 'Loading your booked bets…';
        if (list) list.innerHTML = '<div class="sp-empty">Loading booked bets&hellip;</div>';
        loadPlayerBets().then(renderCheckBet);
    }

    function openCheckBetModal() {
        var modal = $('spCheckBetModal');
        if (!modal) return;
        state.checkBetTab = 'all';
        modal.hidden = false;
        openTrackedModal('check-bet');
        renderCheckBet();
        refreshCheckBetHistory();
    }

    function closeCheckBetModal() {
        var modal = $('spCheckBetModal');
        if (modal) modal.hidden = true;
        closeTrackedModal('check-bet');
    }

    function formatBetMatchSnapshot(match, bet) {
        match = match || {};
        var currentStatus = String(match.status || '').toLowerCase();
        var currentPhase = String(match.phase || '').toLowerCase();
        var currentIsLive = isLiveMatch({
            status: currentStatus,
            phase: currentPhase,
            kickoff: match.kickoff || bet.kickoff
        });
        var currentIsFinal = ['done', 'finished', 'settled'].indexOf(currentStatus) >= 0;
        var useCurrentSnapshot = currentIsLive || currentIsFinal;
        var homeScore = useCurrentSnapshot && match.homeScore != null ? match.homeScore : bet.homeScore;
        var awayScore = useCurrentSnapshot && match.awayScore != null ? match.awayScore : bet.awayScore;
        var scoreKnown = homeScore != null && awayScore != null;
        var status = useCurrentSnapshot ? currentStatus : String(bet.matchStatus || currentStatus).toLowerCase();
        var phase = useCurrentSnapshot ? currentPhase : String(bet.matchPhase || currentPhase).toLowerCase();
        var isLive = isLiveMatch({
            status: match.status || bet.matchStatus || status,
            phase: match.phase || bet.matchPhase || phase,
            kickoff: match.kickoff || bet.kickoff
        });
        var isFinal = ['done', 'finished', 'settled'].indexOf(status) >= 0;
        if (!scoreKnown && !isLive && !isFinal) return '';
        var label = scoreKnown ? Number(homeScore) + ' - ' + Number(awayScore) : '';
        if (isLive) return 'LIVE' + (label ? ' · ' + label : '');
        if (isFinal) {
            var selectionStatus = bet.resultPickKey
                ? (String(bet.pick) === String(bet.resultPickKey) ? 'WON' : 'LOST')
                : '';
            return 'FT' + (label ? ' · ' + label : '') + (selectionStatus ? ' · ' + selectionStatus : '');
        }
        return label;
    }

    function renderSlipArchive(container, tab) {
        var bets = getSlipTabBets(tab);
        container.innerHTML = bets.length
            ? renderSlipArchiveMarkup(bets)
            : '<div class="sp-empty">no ' + escapeMatchText(tab) + ' bets yet</div>';
    }

    function renderBooking() {
        var container = $('spBookingList');
        if (!container) return;
        var openBets = state.history.filter(function (h) { return h.status === 'open'; });
        $('spBookingCount').textContent = openBets.length;
        if (openBets.length === 0) {
            container.innerHTML = '<div class="sp-empty">no open bets</div>';
            return;
        }
        container.innerHTML = openBets.slice().reverse().map(function (h) {
            var timeStr = fmtDate(h.createdAt);
            return '<div class="sp-slip-row" data-bet-id="' + h.id + '" style="cursor:pointer;">' +
                '<span class="sp-slip-pick">' + h.label + '</span>' +
                '<span class="sp-slip-odd">' + h.odds.toFixed(2) + '</span>' +
                '<span class="sp-slip-meta">' + h.homeCode + ' vs ' + h.awayCode + '</span>' +
                '<span class="sp-slip-phase-wrap"><span class="sp-slip-phase bet">OPEN</span></span>' +
                (h.serverId ? '' : '<button class="sp-slip-x" data-remove-bet="' + h.id + '" type="button">&times;</button>') +
            '</div>';
        }).join('');
    }

    function renderSlip() {
        var container = $('spSlipList');
        if (!container) return;
        renderSlipTabs();
        $('spSlipCount').textContent = state.pending.length;
        if (state.slipTab !== 'open') {
            renderSlipArchive(container, state.slipTab);
        } else if (state.pending.length === 0 && !getSlipTabBets('open').length) {
            container.innerHTML = '<div class="sp-empty">no selection yet</div>';
        } else {
            var pendingHtml = '';
            if (state.pending.length) {
                var runOdd = 1;
                var cashbackSettings = window.spCashbackAdjuster;
                var cashbackEligible = !!(cashbackSettings && cashbackSettings.enabled &&
                    state.pending.length >= (Number(cashbackSettings.minSelections) || 1) &&
                    state.pending.every(function (selection) {
                        return Number(selection.odds) >= (Number(cashbackSettings.minOdd) || 1.01);
                    }));
                var cashbackIndicator = cashbackEligible
                    ? '<div style="margin:6px 8px;padding:8px 10px;border:1px solid #22c55e;border-radius:8px;background:rgba(34,197,94,.12);color:#86efac;font-weight:800;">◆ CASHBACK AVAILABLE</div>'
                    : '';
                pendingHtml = state.pending.map(function (p, i) {
                    runOdd *= p.odds;
                    var qualifyingSelection = !!(cashbackEligible &&
                        Number(p.odds) >= (Number(cashbackSettings.minOdd) || 1.01));
                    return '<div class="sp-slip-row' + (qualifyingSelection ? ' sp-cashback-key-selection' : '') + '" style="' + (qualifyingSelection ? 'border-left:4px solid #22c55e;' : '') + '">' +
                        '<span class="sp-slip-pick">' + p.label + '</span>' +
                        '<span class="sp-slip-odd">' + p.odds.toFixed(2) + '</span>' +
                        '<span class="sp-slip-meta">' + p.match.home.code + ' vs ' + p.match.away.code + '</span>' +
                        '<span class="sp-slip-phase-wrap"><span class="sp-slip-phase bet">PRE</span></span>' +
                        '<span class="sp-slip-win" title="Accumulated odds">&times;' + runOdd.toFixed(2) + '</span>' +
                        '<button class="sp-slip-x" data-remove="' + i + '" type="button">&times;</button>' +
                    '</div>';
                }).join('');
                if (cashbackIndicator) pendingHtml = cashbackIndicator + pendingHtml;
            }
            var openBets = getSlipTabBets('open');
            var bookedHtml = openBets.length
                ? '<div class="sp-slip-archive-label">Open booked slips</div>' + renderSlipArchiveMarkup(openBets)
                : '';
            container.innerHTML = pendingHtml + bookedHtml;
        }
        updateTotal();
    }

    function updateTotal() {
        var stake = parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 0;
        var totalOdd = state.pending.reduce(function (acc, p) { return acc * p.odds; }, 1);
        var totalPossibleWin = stake * totalOdd;
        $('spTotal').textContent = money(stake);
        var totalWinEl = $('spTotalWin');
        if (totalWinEl) totalWinEl.textContent = money(totalPossibleWin);
        var confirmButton = $('spConfirm');
        if (confirmButton) confirmButton.disabled = bookingInProgress;
        var overlayConfirm = $('spOverlayConfirm');
        if (overlayConfirm) overlayConfirm.disabled = bookingInProgress;
    }

    function renderWinners() {
        var container = $('spWinners');
        if (!container) return;
        var wonSlips = {};
        state.history.filter(function (bet) { return bet.status === 'won'; }).forEach(function (bet) {
            var slipId = bet.slipId || bet.id;
            if (!wonSlips[slipId]) wonSlips[slipId] = [];
            wonSlips[slipId].push(bet);
        });
        var slipIds = Object.keys(wonSlips);
        $('spWinnersCount').textContent = slipIds.length;
        if (!slipIds.length) {
            container.innerHTML = '<div class="sp-empty">no winners yet</div>';
        } else {
            container.innerHTML = slipIds.reverse().map(function (slipId) {
                var group = wonSlips[slipId];
                var first = group[0];
                var ret = first.potentialWin ? first.ret : first.stake * group.reduce(function (total, bet) { return total * bet.odds; }, 1);
                var timeStr = fmtDate(first.createdAt);
                var matches = group.map(function (bet) { return bet.homeCode + ' vs ' + bet.awayCode; }).join(', ');
                return '<div class="sp-winner-row">' +
                    '<div class="sp-winner-info">' +
                        '<span class="sp-winner-name">' + matches + '</span>' +
                        '<span class="sp-winner-detail">Accumulator · ' + group.length + ' selection(s) | ' + timeStr + '</span>' +
                    '</div>' +
                    '<span class="sp-winner-amount">+' + money(ret) + '</span>' +
                '</div>';
            }).join('');
        }
    }

    function renderSlipTabs() {
        var tabs = $('spSlipTabs');
        if (tabs) {
            tabs.innerHTML =
                '<button class="sp-slip-tab' + (state.slipTab === 'open' ? ' is-on' : '') + '" data-tab="open" role="tab">OPEN</button>' +
                '<button class="sp-slip-tab' + (state.slipTab === 'won' ? ' is-on won' : '') + '" data-tab="won" role="tab">WON</button>' +
                '<button class="sp-slip-tab' + (state.slipTab === 'lost' ? ' is-on lost' : '') + '" data-tab="lost" role="tab">LOST</button>' +
                '<button class="sp-slip-tab' + (state.slipTab === 'history' ? ' is-on' : '') + '" data-tab="history" role="tab">HISTORY</button>';
        }
        var rightTabs = $('spRightSlipTabs');
        if (rightTabs) {
            rightTabs.querySelectorAll('.sp-slip-tab').forEach(function (button) {
                var tab = button.getAttribute('data-tab');
                button.classList.toggle('is-on', tab === state.slipTab);
                button.classList.toggle('won', tab === 'won' && state.slipTab === 'won');
                button.classList.toggle('lost', tab === 'lost' && state.slipTab === 'lost');
                button.setAttribute('aria-selected', String(tab === state.slipTab));
            });
        }
    }

    function renderDock() {
        var dock = $('spDock');
        if (!dock) return;
        var count = state.pending.length + state.history.filter(function (h) { return h.status === 'open'; }).length;
        var badge = $('spDockBadge');
        if (badge) {
            badge.textContent = count;
            badge.hidden = count === 0;
        }
        dock.hidden = !mqlMobile.matches;
        dock.classList.toggle('is-empty', count === 0);
    }

    function renderSlipPop() {
        renderSlipTabs();
        renderDock();
        var container = $('spSlipPopList');
        if (!container) return;
        var openHistoryCount = state.history.filter(function (h) { return h.status === 'open'; }).length;
        var totalOpenCount = state.pending.length + openHistoryCount;
        $('spSlipCount2').textContent = totalOpenCount;
        $('spCircleBadge').textContent = totalOpenCount;
        $('spCircleBadge').hidden = totalOpenCount === 0;

        if (state.slipTab === 'open') {
            var openHistoryBets = state.history.filter(function (h) { return h.status === 'open'; });
            var hasPending = state.pending.length > 0;
            var hasOpenBets = openHistoryBets.length > 0;

            if (!hasPending && !hasOpenBets) {
                container.innerHTML = '<div class="sp-empty">no open bets</div>';
            } else {
                var html = '';
                if (hasPending) {
                    var runOdd = 1;
                    html += state.pending.map(function (p, i) {
                        runOdd *= p.odds;
                        return '<div class="sp-slip-row">' +
                            '<span class="sp-slip-pick">' + p.label + '</span>' +
                            '<span class="sp-slip-odd">' + p.odds.toFixed(2) + '</span>' +
                            '<span class="sp-slip-meta">' + p.match.home.code + ' vs ' + p.match.away.code + '</span>' +
                            '<span class="sp-slip-phase-wrap"><span class="sp-slip-phase bet">PRE</span></span>' +
                            '<span class="sp-slip-win" title="Accumulated odds">&times;' + runOdd.toFixed(2) + '</span>' +
                            '<button class="sp-slip-x" data-remove="' + i + '" type="button">&times;</button>' +
                        '</div>';
                    }).join('');
                }
                if (hasOpenBets) {
                    var slipGroups = {};
                    openHistoryBets.forEach(function (h) {
                        var sid = h.slipId || h.id;
                        if (!slipGroups[sid]) slipGroups[sid] = [];
                        slipGroups[sid].push(h);
                    });
                    var slipIndex = 1;
                    html += '<div class="sp-slipgroup-head">' +
                        '<span>DATE</span><span>SLIP</span><span>MATCH</span><span class="sg-h-win">WIN</span><span class="sg-h-odd">ODD</span>' +
                    '</div>';
                    Object.keys(slipGroups).reverse().forEach(function (sid) {
                        var group = slipGroups[sid];
                        var first = group[0];
                        var totalOdd = first.totalOdds || group.reduce(function (acc, h) { return acc * h.odds; }, 1);
                        var totalWin = first.potentialWin || (first.stake * totalOdd);
                        var matchCount = group.length;
                        var dateStr = fmtDate(first.createdAt);
                        var matchLabel = matchCount === 1
                            ? (first.homeCode + ' vs ' + first.awayCode)
                            : (matchCount + ' matches');
                        html += '<div class="sp-slipgroup-row" data-slip-id="' + sid + '">' +
                            '<span class="sg-date">' + dateStr + '</span>' +
                            '<span class="sg-slip">Slip ' + slipIndex + '</span>' +
                            '<span class="sg-match">' + matchLabel + '<small>stake ' + moneyShort(first.stake) + '</small></span>' +
                            '<span class="sg-win">+' + moneyShort(totalWin) + '</span>' +
                            '<span class="sg-odd">' + totalOdd.toFixed(2) + '</span>' +
                        '</div>';
                        slipIndex++;
                    });
                }
                container.innerHTML = html;
            }
            $('spOverlayStake').style.display = 'block';
            $('spPopPresets').style.display = 'flex';
            document.getElementById('spOverlayConfirm').style.display = 'inline-flex';
            $('spOverlayClear').style.display = 'inline-flex';
        } else if (state.slipTab === 'won' || state.slipTab === 'lost' || state.slipTab === 'history') {
            var bets = getSlipTabBets(state.slipTab);
            if (bets.length === 0) {
                container.innerHTML = '<div class="sp-empty">no ' + state.slipTab + ' bets yet</div>';
            } else {
                var slipGroups = {};
                bets.forEach(function (h) {
                    var sid = h.slipId || h.id;
                    if (!slipGroups[sid]) slipGroups[sid] = [];
                    slipGroups[sid].push(h);
                });
                var html = '';
                html += '<div class="sp-slipgroup-head">' +
                    '<span>DATE</span><span>SLIP</span><span>MATCH</span><span class="sg-h-win">WIN</span><span class="sg-h-odd">ODD</span>' +
                '</div>';
                Object.keys(slipGroups).reverse().forEach(function (sid, idx) {
                    var group = slipGroups[sid];
                    var first = group[0];
                    var matchCount = group.length;
                    var totalOdd = first.totalOdds || group.reduce(function (acc, h) { return acc * h.odds; }, 1);
                    var totalWin = first.status === 'won'
                        ? (first.ret || first.potentialWin || (first.stake * totalOdd))
                        : 0;
                    var dateStr = fmtDate(first.createdAt);
                    var matchLabel = matchCount === 1
                        ? (first.homeCode + ' vs ' + first.awayCode)
                        : (matchCount + ' matches');
                    var statusClass = first.status === 'won' ? 'is-won' : first.status === 'lost' ? 'is-lost' : '';
                    var resultSummary = group.map(function (bet) {
                        if (!bet.resultPickLabel) return '';
                        return bet.market + ': ' + bet.pick + ' → ' + bet.resultPickLabel;
                    }).filter(Boolean).join(' · ');
                    var slipNumber = idx + 1;
                    // Build detailed match list for this slip
                    var matchDetailsHtml = group.map(function (bet, betIdx) {
                        var selectionStatus = String(bet.selectionStatus || '').toLowerCase();
                        var hasResult = bet.resultPickKey != null && bet.resultPickKey !== '';
                        var isWon = selectionStatus === 'won' || (!selectionStatus && hasResult &&
                            String(bet.resultPickKey) === String(bet.pick));
                        var isLost = selectionStatus === 'lost' || (!selectionStatus && hasResult &&
                            String(bet.resultPickKey) !== String(bet.pick));
                        var resultClass = isWon ? 'sp-result-won' : (isLost ? 'sp-result-lost' : 'sp-result-pending');
                        var resultLabel = isWon ? 'WON' : (isLost ? 'LOST' : 'OPEN');
                        return '<div class="sp-slip-match-detail ' + resultClass + '">' +
                            '<span class="sp-match-result">' + resultLabel + '</span>' +
                            '<span class="sp-match-info">' + bet.homeCode + ' vs ' + bet.awayCode + '</span>' +
                            '<span class="sp-match-market">' + (bet.market ? bet.market + ' · ' : '') + bet.pick + '</span>' +
                            '<span class="sp-match-odds">@ ' + bet.odds.toFixed(2) + '</span>' +
                        '</div>';
                    }).join('');
                    html += '<div class="sp-slipgroup-row ' + statusClass + '" data-slip-id="' + sid + '">' +
                        '<span class="sg-date">' + dateStr + '</span>' +
                        '<span class="sg-slip">Slip ' + slipNumber + '</span>' +
                        '<span class="sg-match">' + matchLabel + '<small>stake ' + moneyShort(first.stake) + '</small>' +
                        (matchDetailsHtml ? '<div class="sp-slip-match-details">' + matchDetailsHtml + '</div>' : '') + '</span>' +
                        '<span class="sg-win">+' + moneyShort(totalWin) + '</span>' +
                        '<span class="sg-odd">' + totalOdd.toFixed(2) + '</span>' +
                    '</div>';
                });
                container.innerHTML = html;
            }
            $('spOverlayStake').style.display = 'none';
            $('spPopPresets').style.display = 'none';
            document.getElementById('spOverlayConfirm').style.display = 'none';
            $('spOverlayClear').style.display = 'none';
        }
        updateOverlayTotal();
    }

    function updateOverlayTotal() {
        var stake = parseFloat($('spOverlayStake').value) || 0;
        var totalOdd = state.pending.reduce(function (acc, p) { return acc * p.odds; }, 1);
        var totalPossibleWin = stake * totalOdd;
        $('spOverlayTotal').textContent = money(stake);
        var totalWinEl = $('spOverlayTotalWin');
        if (totalWinEl) totalWinEl.textContent = money(totalPossibleWin);
        $('spOverlayConfirm').disabled = state.pending.length === 0 || stake <= 0;
    }

    function openSlipPop() {
        var pop = $('spBetOverlay');
        if (pop && !pop.open) {
            pop.showModal();
            renderSlipPop();
            openTrackedModal('slip');
        }
    }

    function closeSlipPop() {
        var pop = $('spBetOverlay');
        if (pop && pop.open) pop.close();
        closeTrackedModal('slip');
    }

    function showPaperSlipConfirmation(paperSlip) {
        if (!el.paperSlipModal || !paperSlip) {
            var fallbackId = paperSlip && (paperSlip.paper_slip_id || paperSlip.id);
            showToast(fallbackId
                ? 'Paper Bet ID: ' + fallbackId + '. Write it down and take it to a cashier.'
                : 'Could not display the paper Bet ID. Contact support before trying again.', !fallbackId);
            return;
        }
        el.paperSlipCode.textContent = paperSlip.paper_slip_id || paperSlip.id || '';
        el.paperSlipCopyStatus.textContent = '';
        el.paperSlipSummary.innerHTML = '';
        [
            ['Stake', money(Number(paperSlip.stake) || 0)],
            ['Total odds', (Number(paperSlip.total_odds) || 1).toFixed(2)],
            ['Possible win', money(Number(paperSlip.potential_win) || 0)]
        ].forEach(function (item) {
            var metric = document.createElement('div');
            var label = document.createElement('span');
            var value = document.createElement('strong');
            label.textContent = item[0];
            value.textContent = item[1];
            metric.appendChild(label);
            metric.appendChild(value);
            el.paperSlipSummary.appendChild(metric);
        });
        el.paperSlipSelections.innerHTML = '';
        (paperSlip.selections || []).forEach(function (selection) {
            var row = document.createElement('div');
            row.className = 'sp-paper-slip-selection';
            row.textContent = [
                [selection.home_team_name, selection.away_team_name].filter(Boolean).join(' vs '),
                selection.market_key,
                selection.pick_label,
                '@ ' + (Number(selection.odds_value) || 0).toFixed(2)
            ].filter(Boolean).join(' · ');
            el.paperSlipSelections.appendChild(row);
        });
        var note = el.paperSlipModal.querySelector('.sp-paper-slip-note');
        if (note) {
            note.textContent = paperSlip.status === 'booked'
                ? 'This Bet ID has already been booked at a cashier. Keep it as your reference.'
                : 'Show this ID to a cashier. Your bet is not booked and your wallet is not charged until the cashier takes your stake and prints the ticket.';
        }
        el.paperSlipModal.hidden = false;
        openTrackedModal('paper-slip');
    }

    function closePaperSlipConfirmation() {
        if (!el.paperSlipModal) return;
        el.paperSlipModal.hidden = true;
        closeTrackedModal('paper-slip');
        updateTotal();
    }

    function copyPaperSlipId() {
        var value = el.paperSlipCode ? el.paperSlipCode.textContent.trim() : '';
        if (!value) {
            el.paperSlipCopyStatus.textContent = 'Bet ID is not available to copy.';
            return;
        }
        function setCopied(success) {
            el.paperSlipCopyStatus.textContent = success
                ? 'Bet ID copied.'
                : 'Could not copy automatically. Select and copy the Bet ID above.';
        }
        if (navigator.clipboard && window.isSecureContext) {
            navigator.clipboard.writeText(value).then(function () {
                setCopied(true);
            }).catch(function (error) {
                console.warn('[SPORT] Could not copy paper Bet ID:', error);
                setCopied(false);
            });
            return;
        }
        var field = document.createElement('textarea');
        field.value = value;
        field.setAttribute('readonly', '');
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        var copied = false;
        try { copied = document.execCommand('copy'); } catch (error) {
            console.warn('[SPORT] Could not copy paper Bet ID:', error);
        }
        field.remove();
        setCopied(copied);
    }

    // ==================== SEARCH ====================

    function renderSearchResults() {
        var container = $('spSearchResults');
        if (!container) return;
        var query = (state.searchQuery || '').toLowerCase().trim();
        if (!query) {
            container.hidden = true;
            container.innerHTML = '';
            renderStadiumMatches();
            return;
        }
        var results = [];
        state.matches.forEach(function (m) {
            var hay = [
                m.home && (m.home.name || m.home.code),
                m.home && m.home.code,
                m.away && (m.away.name || m.away.code),
                m.away && m.away.code,
                m.leagueName,
                m.leagueCode,
                m.sport
            ].join(' ').toLowerCase();
            if (hay.indexOf(query) >= 0) {
                results.push(m);
            }
        });
        if (results.length === 0) {
            container.innerHTML = '<div class="sp-search-item">no results</div>';
            container.hidden = false;
            renderStadiumMatches();
            return;
        }
        container.innerHTML = results.slice(0, 10).map(function (m) {
            return '<div class="sp-search-item" data-match-id="' + escapeMatchText(m.id) + '">' +
                '<strong>' + escapeMatchText((m.home && (m.home.name || m.home.code)) || 'Home') +
                ' vs ' + escapeMatchText((m.away && (m.away.name || m.away.code)) || 'Away') + '</strong>' +
                '<small>' + escapeMatchText(m.leagueName || m.leagueCode || '') + ' · ' +
                escapeMatchText(fmtKickoff(m.kickoff)) + '</small>' +
            '</div>';
        }).join('');
        container.hidden = false;
        renderStadiumMatches();
    }

    function renderStadiumMatches() {
        var promotionMarker = $('spStadiumPromo');
        if (promotionMarker) promotionMarker.hidden = state.promotions.length === 0;
        var scene = $('spStadiumScene');
        var matches = state.matches.filter(function (match) {
            return (match.sport || 'football') === 'football';
        });
        matches.sort(function (a, b) {
            var aLive = isLiveMatch(a);
            var bLive = isLiveMatch(b);
            if (aLive !== bLive) return aLive ? -1 : 1;
            var aKickoff = new Date(a.kickoff).getTime();
            var bKickoff = new Date(b.kickoff).getTime();
            if (!Number.isFinite(aKickoff)) return 1;
            if (!Number.isFinite(bKickoff)) return -1;
            return aKickoff - bKickoff;
        });
        if (!matches.length) {
            if (scene) scene.innerHTML = '<div class="sp-empty">Select a football match to view the stadium.</div>';
            return;
        }

        var selectedMatch = matches.find(function (match) {
            return String(match.id) === String(state.stadiumMatchId);
        });
        if (!selectedMatch) {
            selectedMatch = matches[0];
            state.stadiumMatchId = selectedMatch.id;
        }
        if (scene) renderStadiumScene(selectedMatch);
    }

    function renderStadiumScene(match) {
        var scene = $('spStadiumScene');
        if (!scene) return;
        var status = getStadiumMatchStatus(match);
        var kickoff = new Date(match.kickoff);
        var kickoffDisplay = getKickoffCalendarDisplay(match.kickoff);
        var dateText = Number.isFinite(kickoff.getTime())
            ? 'Gregorian: ' + kickoffDisplay.gregorian + ' · Ethiopian: ' + kickoffDisplay.ethiopian
            : 'Date unavailable';
        var timeText = fmtTimeShort(match.kickoff);
        var hasScore = status.kind === 'live' || status.kind === 'finished';
        var scoreText = hasScore
            ? Number(match.homeScore || 0) + '<span>:</span>' + Number(match.awayScore || 0)
            : '<span class="sp-stadium-board-vs">VS</span>';
        var promotion = state.promotions.length
            ? '<span class="sp-stadium-promo-tag">🔥 PROMO</span>'
            : '';

        scene.innerHTML =
            '<div class="sp-stadium-scoreboard">' +
                '<div class="sp-stadium-scoreboard-league">' +
                    '<span>' + escapeMatchText(match.leagueName || match.leagueCode || 'FOOTBALL') + '</span>' +
                    '<span class="sp-stadium-status is-' + status.kind + '">' + escapeMatchText(status.label) + '</span>' +
                '</div>' +
                '<div class="sp-stadium-scoreboard-match">' +
                    '<div class="sp-stadium-board-team">' +
                        '<span class="sp-stadium-side-label">HOME</span>' +
                        renderStadiumTeam(match.home) +
                    '</div>' +
                    '<div class="sp-stadium-score">' + scoreText + '</div>' +
                    '<div class="sp-stadium-board-team">' +
                        '<span class="sp-stadium-side-label">AWAY</span>' +
                        renderStadiumTeam(match.away) +
                    '</div>' +
                '</div>' +
                '<div class="sp-stadium-board-meta">' + escapeMatchText(dateText) + ' · ' +
                    escapeMatchText(timeText) + (promotion ? ' ' + promotion : '') + '</div>' +
            '</div>' +
            '<div class="sp-stadium-arena" role="img" aria-label="Illustrated football stadium">' +
                '<div class="sp-stadium-lights"></div>' +
                '<div class="sp-stadium-stands"><span>● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ● ●</span></div>' +
                '<div class="sp-stadium-pitch">' +
                    '<div class="sp-pitch-halfway"></div>' +
                    '<div class="sp-pitch-center-circle"></div>' +
                    '<div class="sp-pitch-center-spot"></div>' +
                    '<div class="sp-pitch-box sp-pitch-box-home"></div>' +
                    '<div class="sp-pitch-box sp-pitch-box-away"></div>' +
                    '<div class="sp-pitch-goal sp-pitch-goal-home"></div>' +
                    '<div class="sp-pitch-goal sp-pitch-goal-away"></div>' +
                    renderStadiumPitchCrest(match.home, 'home') +
                    renderStadiumPitchCrest(match.away, 'away') +
                    '<span class="sp-pitch-player sp-pitch-player-one"></span>' +
                    '<span class="sp-pitch-player sp-pitch-player-two"></span>' +
                    '<span class="sp-pitch-player sp-pitch-player-three"></span>' +
                    '<span class="sp-pitch-ball"></span>' +
                '</div>' +
            '</div>' +
            '<div class="sp-stadium-scene-foot">' +
                '<span>' + escapeMatchText(match.home.name) + ' <strong>VS</strong> ' + escapeMatchText(match.away.name) + '</span>' +
                '<button type="button" class="sp-stadium-odds-button" data-stadium-odds-id="' +
                    escapeMatchText(match.id) + '">MATCH ODDS</button>' +
            '</div>';
        Array.prototype.forEach.call(scene.querySelectorAll('.sp-stadium-crest'), function (image) {
            image.addEventListener('error', function () { image.hidden = true; }, { once: true });
        });
    }

    function renderStadiumPitchCrest(team, side) {
        var imageUrl = team && (team.logoUrl || (team.code
            ? '/api/sport-own-manage/club-logo/' + encodeURIComponent(team.code) + '.svg'
            : ''));
        var initials = String(team && (team.name || team.code) || '?').split(/\s+/)
            .filter(Boolean).slice(0, 2).map(function (part) {
                return part.charAt(0);
            }).join('').toUpperCase();
        return '<span class="sp-pitch-club sp-pitch-club-' + side + '" aria-label="' +
            escapeMatchText((side === 'home' ? 'Home' : 'Away') + ': ' + (team && team.name || 'Team')) + '">' +
            (imageUrl
                ? '<img src="' + escapeMatchText(imageUrl) + '" alt="" aria-hidden="true">'
                : '<span aria-hidden="true">' + escapeMatchText(initials) + '</span>') +
        '</span>';
    }

    function selectStadiumMatch(match) {
        if (!match || (match.sport || 'football') !== 'football') return;
        state.stadiumMatchId = match.id;
        renderStadiumMatches();
    }

    function renderStadiumTeam(team) {
        var name = team && (team.name || team.code) || 'Team';
        var initials = String(name).split(/\s+/).filter(Boolean).slice(0, 2)
            .map(function (part) { return part.charAt(0); }).join('').toUpperCase();
        var imageUrl = team && (team.logoUrl || (team.code
            ? '/api/sport-own-manage/club-logo/' + encodeURIComponent(team.code) + '.svg'
            : ''));
        return '<span class="sp-stadium-team">' +
            '<span class="sp-stadium-crest-fallback" aria-hidden="true">' + escapeMatchText(initials || '?') + '</span>' +
            (imageUrl ? '<img class="sp-stadium-crest" src="' + escapeMatchText(imageUrl) +
                '" alt="" aria-hidden="true">' : '') +
            '<span class="sp-stadium-team-name">' + escapeMatchText(name) + '</span>' +
        '</span>';
    }

    function getStadiumMatchStatus(match) {
        var status = String(match.status || '').toLowerCase().replace(/[_\s]+/g, '-');
        var phase = String(match.phase || '').toLowerCase().replace(/[_\s]+/g, '-');
        if (isLiveMatch(match)) return { label: 'LIVE', kind: 'live' };
        if (['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time'].indexOf(status) >= 0 ||
            ['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full-time'].indexOf(phase) >= 0) {
            return { label: 'FINISHED', kind: 'finished' };
        }
        if (status === 'postponed' || phase === 'postponed') return { label: 'POSTPONED', kind: 'paused' };
        if (status === 'cancelled' || status === 'canceled' || phase === 'cancelled' || phase === 'canceled') {
            return { label: 'CANCELLED', kind: 'paused' };
        }
        return { label: status === 'suspended' || phase === 'suspended' ? 'SUSPENDED' : 'UPCOMING', kind: 'upcoming' };
    }

    // ==================== BET DETAIL MODAL ====================

    function showBetDetailModal(bet) {
        var modal = $('spBetModal');
        if (!modal) return;
        stopCashoutPreviewRetry();
        var ret = bet.ret || (bet.stake * bet.odds);
        var timeStr = fmtDate(bet.createdAt);
        var statusLabel = bet.status === 'won' ? 'WON' : (bet.status === 'lost' ? 'LOST' : 'OPEN');
        var statusColor = bet.status === 'won' ? 'var(--sp-success)' : (bet.status === 'lost' ? 'var(--sp-danger)' : 'var(--sp-accent)');
        $('spModalBody').innerHTML =
            '<div class="sp-modal-detail sp-bet-detail">' +
                '<div class="sp-detail-league">' + escapeMatchText(bet.leagueCode || '') + '</div>' +
                '<div class="sp-detail-title">' + escapeMatchText(bet.homeCode) + ' vs ' + escapeMatchText(bet.awayCode) + '</div>' +
                '<div class="sp-detail-time">' + escapeMatchText(timeStr) + '</div>' +
                '<div class="sp-detail-card sp-detail-selection">' +
                    '<div class="sp-detail-label">SELECTION</div>' +
                    '<div class="sp-detail-value">' + escapeMatchText(bet.label) + ' @ ' + Number(bet.odds).toFixed(2) + '</div>' +
                '</div>' +
                '<div class="sp-detail-grid">' +
                    '<div class="sp-detail-card">' +
                        '<div class="sp-detail-label">STAKE</div>' +
                        '<div class="sp-detail-value">' + money(bet.stake) + '</div>' +
                    '</div>' +
                    '<div class="sp-detail-card">' +
                        '<div class="sp-detail-label">POSSIBLE WIN</div>' +
                        '<div class="sp-detail-value" style="color:' + statusColor + ';">+' + money(ret) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="sp-detail-card">' +
                    '<div class="sp-detail-label">STATUS</div>' +
                    '<div class="sp-detail-value" style="color:' + statusColor + ';">' + statusLabel + '</div>' +
                '</div>' +
                '<div class="sp-detail-card">' +
                    '<div class="sp-detail-label">CASHBACK</div>' +
                    '<div class="sp-detail-value" style="color:' +
                        (window.spCashbackAdjuster && window.spCashbackAdjuster.enabled && Number(bet.cashback) > 0 ? '#22c55e' : 'inherit') + ';">' +
                        (window.spCashbackAdjuster && window.spCashbackAdjuster.enabled && Number(bet.cashback) > 0
                            ? 'Cashback: ' + money(bet.cashback)
                            : 'Unavailable') +
                    '</div>' +
                '</div>' +
            '</div>';
        modal.hidden = false;
        openTrackedModal('bet');
    }

    function showSlipDetailModal(bets, slipNumber) {
        var modal = $('spBetModal');
        if (!modal) return;
        var first = bets[0];
        var totalOdd = first.totalOdds || bets.reduce(function (acc, b) { return acc * b.odds; }, 1);
        var slipStatus = String(first.status || 'open').toLowerCase();
        var wonCount = bets.filter(function (bet) {
            return String(bet.selectionStatus || '').toLowerCase() === 'won';
        }).length;
        var openCount = bets.filter(function (bet) {
            return String(bet.selectionStatus || '').toLowerCase() === 'open';
        }).length;
        var liveCount = bets.filter(function (bet) {
            return String(bet.selectionStatus || '').toLowerCase() === 'open' && isLiveMatch({
                status: bet.matchStatus,
                phase: bet.matchPhase,
                kickoff: bet.kickoff
            });
        }).length;
        var totalWin = slipStatus === 'won'
            ? (first.ret || first.potentialWin || (first.stake * totalOdd))
            : (slipStatus === 'cashed_out' ? (first.cashoutPaid || first.ret || 0)
                : (slipStatus === 'open' ? (first.potentialWin || first.stake * totalOdd) : 0));
        var timeStr = fmtDate(first.createdAt);
        var statusLabel = slipStatus.toUpperCase();
        if (slipStatus === 'cashed_out') statusLabel = 'CASHED OUT';
        else if (slipStatus === 'open' && liveCount > 0) {
            statusLabel = 'LIVE · ' + wonCount + ' WON · ' + liveCount + ' LIVE' +
                (openCount > liveCount ? ' · ' + (openCount - liveCount) + ' STILL OPEN' : '');
        } else if (slipStatus === 'open' && wonCount > 0) {
            statusLabel = 'OPEN · ' + wonCount + ' WON · ' + openCount + ' STILL OPEN';
        }
        var statusColor = slipStatus === 'won' || slipStatus === 'cashed_out'
            ? 'var(--sp-success)' : (slipStatus === 'lost' ? 'var(--sp-danger)' : 'var(--sp-accent)');
        var totalWinLabel = slipStatus === 'cashed_out' ? 'CASH-OUT RETURN' : 'TOTAL WIN';
        var totalWinPrefix = slipStatus === 'cashed_out' ? '' : '+';
        var cashoutSlipId = first.serverId && first.slipId != null ? String(first.slipId) : '';
        var canCheckCashout = slipStatus === 'open' && !!cashoutSlipId;
        var matchList = bets.map(function (b, i) {
            var matchDate = b.kickoff ? fmtDate(b.kickoff) : '—';
            var selectionStatus = String(b.selectionStatus || '').toLowerCase();
            var hasResult = b.resultPickKey != null && b.resultPickKey !== '';
            var isWon = selectionStatus === 'won' || (!selectionStatus && hasResult &&
                String(b.resultPickKey) === String(b.pick));
            var isLost = selectionStatus === 'lost' || (!selectionStatus && hasResult &&
                String(b.resultPickKey) !== String(b.pick));
            var isLive = selectionStatus === 'open' && isLiveMatch({
                status: b.matchStatus,
                phase: b.matchPhase,
                kickoff: b.kickoff
            });
            var resultClass = isWon ? 'sp-result-won' : (isLost ? 'sp-result-lost' : 'sp-result-pending');
            var resultLabel = isWon ? 'WON' : (isLost ? 'LOST' : (isLive ? 'LIVE' : 'OPEN'));
            var resultColor = isWon ? 'var(--sp-success)' : (isLost ? 'var(--sp-danger)' : '#ffa500');
            return '<div class="sp-modal-match-detail ' + resultClass + '">' +
                '<div class="sp-detail-match-head">' +
                    '<span class="sp-detail-match-name"><span>#' + (i + 1) + '</span> ' + escapeMatchText(b.homeCode) + ' vs ' + escapeMatchText(b.awayCode) + '</span>' +
                    '<span class="sp-detail-match-date">' + escapeMatchText(matchDate) + '</span>' +
                '</div>' +
                '<div class="sp-detail-match-pick">' +
                    '<span>' + escapeMatchText(b.label) + '</span>' +
                    '<span>@ ' + Number(b.odds).toFixed(2) + '</span>' +
                '</div>' +
                '<div class="sp-detail-match-result">' +
                    '<span style="color:' + resultColor + ';">' + resultLabel + '</span>' +
                    (b.resultPickLabel ? '<span>Result: ' + escapeMatchText(b.resultPickLabel) + '</span>' : '') +
                '</div>' +
            '</div>';
        }).join('');
        var slipLabel = slipNumber ? 'Slip ' + slipNumber : '';
        $('spModalBody').innerHTML =
            '<div class="sp-modal-detail sp-bet-detail">' +

                '<div class="sp-detail-league">' + escapeMatchText(first.leagueCode || '') + '</div>' +
                '<div class="sp-detail-title">' + escapeMatchText(slipLabel) + ' — ' + bets.length + ' SELECTIONS</div>' +
                '<div class="sp-detail-time">' + escapeMatchText(timeStr) + '</div>' +
                '<div class="sp-detail-grid">' +
                    '<div class="sp-detail-card">' +
                        '<div class="sp-detail-label">STAKE</div>' +
                        '<div class="sp-detail-value">' + money(first.stake) + '</div>' +
                    '</div>' +
                    '<div class="sp-detail-card">' +
                        '<div class="sp-detail-label">TOTAL ODD</div>' +
                        '<div class="sp-detail-value sp-detail-accent">' + totalOdd.toFixed(2) + '</div>' +
                    '</div>' +
                '</div>' +
                '<div class="sp-detail-card">' +
                    '<div class="sp-detail-label">' + totalWinLabel + '</div>' +
                    '<div class="sp-detail-value" style="color:' + statusColor + ';">' + totalWinPrefix + money(totalWin) + '</div>' +
                '</div>' +
                '<div class="sp-detail-card">' +
                    '<div class="sp-detail-label">STATUS</div>' +
                    '<div class="sp-detail-value" style="color:' + statusColor + ';">' + escapeMatchText(statusLabel) + '</div>' +
                '</div>' +
                '<div class="sp-detail-card" style="' + (window.spCashbackAdjuster && window.spCashbackAdjuster.enabled && Number(first.cashback) > 0 ? 'border-color:#22c55e;background:rgba(34,197,94,.10);' : '') + '">' +
                    '<div class="sp-detail-label">CASHBACK</div>' +
                    '<div class="sp-detail-value" style="color:' + (window.spCashbackAdjuster && window.spCashbackAdjuster.enabled && Number(first.cashback) > 0 ? '#22c55e' : 'inherit') + ';">' +
                        (window.spCashbackAdjuster && window.spCashbackAdjuster.enabled && Number(first.cashback) > 0 ? 'Cashback: ' + money(first.cashback) : 'Unavailable') +
                    '</div>' +
                '</div>' +
                (Number(first.cashoutPaid) > 0 && slipStatus !== 'cashed_out'
                    ? '<div class="sp-detail-card"><div class="sp-detail-label">CASH-OUT PAID</div>' +
                        '<div class="sp-detail-value" style="color:var(--sp-success);">' + money(first.cashoutPaid) + '</div></div>'
                    : '') +
                (canCheckCashout
                    ? '<div class="sp-detail-card sp-slip-cashout-offer">' +
                        '<div class="sp-detail-label">CASH-OUT OFFER</div>' +
                        '<div class="sp-detail-value" id="spSlipCashoutQuote" data-slip-id="' +
                            escapeMatchText(cashoutSlipId) + '" aria-live="polite">Checking eligibility…</div>' +
                        '<button class="sp-cashout-button" type="button" data-cashout-slip="' +
                            escapeMatchText(cashoutSlipId) + '" disabled>' +
                            'CHECKING…</button>' +
                    '</div>'
                    : '') +
                '<div class="sp-detail-section-title">MATCH LIST (' + bets.length + '):</div>' +
                '<div class="sp-modal-match-list">' + matchList + '</div>' +
            '</div>';
        modal.hidden = false;
        openTrackedModal('bet');
        if (canCheckCashout) loadSlipCashoutPreview(cashoutSlipId);
    }

    function loadSlipCashoutPreview(slipId) {
        var quoteElement = $('spSlipCashoutQuote');
        if (!quoteElement || quoteElement.getAttribute('data-slip-id') !== String(slipId)) return;
        if (cashoutPreviewRetryTimer) {
            window.clearTimeout(cashoutPreviewRetryTimer);
            cashoutPreviewRetryTimer = null;
        }
        var requestId = ++cashoutPreviewRequestId;
        quoteElement.textContent = 'Checking eligibility…';
        quoteElement.classList.remove('is-error');
        var button = $('spModalBody').querySelector('[data-cashout-slip]');
        if (button && button.getAttribute('data-cashout-slip') === String(slipId)) {
            button.disabled = true;
            button.textContent = 'CHECKING…';
        }
        sportApiRequest('/bets/' + encodeURIComponent(slipId) + '/cashout-quote', { cache: 'no-store' })
            .then(function (response) {
                var currentQuoteElement = $('spSlipCashoutQuote');
                var amount = Number(response.data && response.data.amount);
                if (requestId !== cashoutPreviewRequestId || !currentQuoteElement ||
                    currentQuoteElement.getAttribute('data-slip-id') !== String(slipId)) return;
                if (!Number.isFinite(amount) || amount < 0.01) {
                    throw new Error('The server could not provide a valid cash-out quote.');
                }
                currentQuoteElement.textContent = money(amount);
                currentQuoteElement.classList.remove('is-error');
                button = $('spModalBody').querySelector('[data-cashout-slip]');
                if (button && button.getAttribute('data-cashout-slip') === String(slipId)) {
                    button.disabled = false;
                    button.textContent = 'CASH OUT';
                }
                if (cashoutPreviewRetryTimer) {
                    window.clearTimeout(cashoutPreviewRetryTimer);
                    cashoutPreviewRetryTimer = null;
                }
            })
            .catch(function (error) {
                if (requestId !== cashoutPreviewRequestId) return;
                console.error('[SPORT] Could not load slip cash-out preview:', error);
                var currentQuoteElement = $('spSlipCashoutQuote');
                if (currentQuoteElement && currentQuoteElement.getAttribute('data-slip-id') === String(slipId)) {
                    currentQuoteElement.textContent = 'Unavailable';
                    currentQuoteElement.classList.add('is-error');
                    button = $('spModalBody').querySelector('[data-cashout-slip]');
                    if (button && button.getAttribute('data-cashout-slip') === String(slipId)) {
                        button.disabled = true;
                        button.textContent = 'NOT AVAILABLE';
                    }
                }
                if (/at least one unsettled selection must be live/i.test(error.message || '')) {
                    cashoutPreviewRetryTimer = window.setTimeout(function () {
                        cashoutPreviewRetryTimer = null;
                        var modal = $('spBetModal');
                        var currentQuoteElement = $('spSlipCashoutQuote');
                        if (modal && !modal.hidden && currentQuoteElement &&
                            currentQuoteElement.getAttribute('data-slip-id') === String(slipId)) {
                            loadSlipCashoutPreview(slipId);
                        }
                    }, 15000);
                }
            });
    }

    function refreshOpenSlipCashoutPreview() {
        var modal = $('spBetModal');
        var quoteElement = $('spSlipCashoutQuote');
        if (!modal || modal.hidden || !quoteElement) return;
        loadSlipCashoutPreview(quoteElement.getAttribute('data-slip-id'));
    }

    function stopCashoutPreviewRetry() {
        cashoutPreviewRequestId++;
        if (cashoutPreviewRetryTimer) {
            window.clearTimeout(cashoutPreviewRetryTimer);
            cashoutPreviewRetryTimer = null;
        }
    }

    function showMatchModal(match) {
        var modal = $('spMatchModal');
        if (!modal) return;
        var m = match;
        selectStadiumMatch(m);
        
        var availableMarkets = [];
        (m.odds || []).forEach(function (odd) {
            if (Number(odd.is_active) !== 0 && odd.market_key &&
                Number.isFinite(Number(odd.odds_value)) && Number(odd.odds_value) > 1 &&
                !availableMarkets.some(function (market) { return market.key === odd.market_key; })) {
                var definition = MARKETS.find(function (item) { return item.key === odd.market_key; });
                availableMarkets.push({
                    key: odd.market_key,
                    label: definition ? (definition.title || definition.label || definition.key) :
                        odd.market_key.replace(/[_-]+/g, ' ').toUpperCase()
                });
            }
        });
        if (!availableMarkets.length) {
            availableMarkets.push({ key: '', label: 'Markets' });
        }
        if (String(state.modalMatchId) !== String(m.id) || !availableMarkets.some(function (market) { return market.key === state.marketTab; })) {
            state.marketTab = availableMarkets[0].key;
        }
        var timeStr = fmtKickoff(m.kickoff);
        state.modalMatchId = m.id;
        var modalStatus = String(m.status || '').toLowerCase();
        var modalTerminal = ['finished', 'finish', 'done', 'ended', 'completed', 'ft', 'full_time', 'full-time',
            'cancelled', 'canceled', 'abandoned', 'postponed'].indexOf(modalStatus) >= 0;
        var modalLiveBettingEnabled = m.liveBettingEnabled === true || Number(m.liveBettingEnabled) === 1;
        var modalMarketSuspended = m.marketSuspended === true || Number(m.marketSuspended) === 1;
        var modalBettingLocked = modalTerminal || modalMarketSuspended ||
            (isLiveMatch(m) && !modalLiveBettingEnabled);

        function renderMarketContent(marketKey) {
            var picks = matchOdds(m, marketKey);
            if (!picks.length) {
                return '<div class="sp-empty">No published odds are available for this match.</div>';
            }
            if (marketKey === 'winner' || marketKey === 'chance') {
                var pickOrder = marketKey === 'winner'
                    ? { '1': 0, HOME: 0, X: 1, DRAW: 1, '2': 2, AWAY: 2 }
                    : { '1X': 0, '12': 1, X2: 2 };
                picks.sort(function (a, b) {
                    var aKey = String(a.pick_key || a.pick_label || '').toUpperCase();
                    var bKey = String(b.pick_key || b.pick_label || '').toUpperCase();
                    var aRank = Object.prototype.hasOwnProperty.call(pickOrder, aKey) ? pickOrder[aKey] : 99;
                    var bRank = Object.prototype.hasOwnProperty.call(pickOrder, bKey) ? pickOrder[bKey] : 99;
                    return aRank - bRank;
                });
            }
            var market = availableMarkets.find(function (item) { return item.key === marketKey; });
            return '<div class="sp-mkmodal-market-heading">' + escapeMatchText(market ? market.label : 'MARKETS') + '</div>' +
                '<div class="sp-mkmodal-odds">' +
                picks.map(function (odd) {
                    var pick = escapeMatchText(odd.pick_key);
                    var label = escapeMatchText(odd.pick_label || odd.pick_key);
                    var isSelected = isPendingSelection(m.id, marketKey, odd.pick_key);
                    var teamClass = getWinnerPickClass(m, marketKey, odd.pick_key, odd.pick_label);
                    var direction = odd.odds_direction === 'up' || odd.odds_direction === 'down'
                        ? odd.odds_direction : '';
                    return '<button class="sp-odd-cell' + teamClass + (isSelected ? ' is-on' : '') +
                        (modalBettingLocked ? ' is-locked' : '') +
                        (Number(odd.is_auto_adjusted) === 1 ||
                            (odd.previous_odds_value != null && Number.isFinite(Number(odd.previous_odds_value)) &&
                                Math.abs(Number(odd.previous_odds_value) - Number(odd.odds_value)) >= 0.005)
                            ? ' is-changed' : '') +
                        (direction ? ' sp-odds-moving sp-odds-moving-' + direction : '') +
                        '" aria-pressed="' + isSelected + '" data-match-id="' + escapeMatchText(m.id) + '" data-market="' +
                        escapeMatchText(marketKey) + '" data-pick="' + pick + '" data-label="' + label +
                        '" data-odds="' + Number(odd.odds_value) + '" type="button"' +
                        (modalBettingLocked ? ' disabled' : '') + '>' +
                        '<span class="sp-odd-cell-label">' + label +
                        (Number(odd.is_auto_adjusted) === 1 ||
                            (odd.previous_odds_value != null && Number.isFinite(Number(odd.previous_odds_value)) &&
                                Math.abs(Number(odd.previous_odds_value) - Number(odd.odds_value)) >= 0.005)
                            ? ' <small>CHANGED</small>' : '') +
                        '</span><span class="sp-odd-cell-val">' +
                        formatOdds(odd.odds_value) +
                        (direction ? '<i class="sp-odds-direction ' + direction + '" aria-label="Odds ' +
                            (direction === 'up' ? 'increased' : 'decreased') + '">' +
                            (direction === 'up' ? '↑' : '↓') + '</i>' : '') +
                        '</span></button>';
                }).join('') + '</div>';
        }

        var marketTabsHtml = availableMarkets.filter(function (market) { return market.key; }).map(function(tab) {
            return '<button class="sp-mkmodal-tab' + (tab.key === state.marketTab ? ' is-on' : '') +
                '" data-market="' + escapeMatchText(tab.key) + '" type="button">' +
                escapeMatchText(tab.label) + '</button>';
        }).join('');

        function renderTeam(team, align) {
            var imageUrl = team.logoUrl || (team.code
                ? '/api/sport-own-manage/club-logo/' + encodeURIComponent(team.code) + '.svg'
                : '');
            var initials = String(team.name || team.code || '?').split(/\s+/).filter(Boolean).slice(0, 2)
                .map(function (part) { return part.charAt(0); }).join('').toUpperCase();
            return '<div class="sp-modal-team sp-modal-team-' + align + '">' +
                '<span class="sp-team-crest-fallback" aria-hidden="true">' + escapeMatchText(initials) + '</span>' +
                (imageUrl ? '<img class="sp-team-crest" src="' + escapeMatchText(imageUrl) +
                    '" alt="" aria-hidden="true">' : '') +
                '<span class="sp-modal-team-name">' + escapeMatchText(team.name) + '</span>' +
                '</div>';
        }
        var liveScore = m.phase === 'live' || m.status === 'live'
            ? '<div class="sp-modal-live-score">' + Number(m.homeScore || 0) + ' - ' + Number(m.awayScore || 0) + '</div>'
            : '';
        var matchStatus = getStadiumMatchStatus(m);
        var promotionBadge = state.promotions.length
            ? '<span class="sp-stadium-promo-tag" aria-label="Sports promotion available">🔥 PROMO</span>'
            : '';
        $('spMatchModalBody').innerHTML =
            '<div style="display:flex;flex-direction:column;gap:6px;padding:4px;">' +
                '<div class="sp-modal-team-row">' +
                    renderTeam(m.home, 'home') +
                    '<span class="sp-modal-versus">VS</span>' +
                    renderTeam(m.away, 'away') +
                '</div>' +
                liveScore +
                '<div class="sp-match-modal-meta">' +
                    '<span>' + escapeMatchText(timeStr) + '</span>' +
                    '<span class="sp-stadium-status is-' + matchStatus.kind + '">' + escapeMatchText(matchStatus.label) + '</span>' +
                    promotionBadge +
                '</div>' +
                '<div class="sp-mkmodal-tabs" style="display:flex;gap:3px;flex-wrap:wrap;margin-bottom:6px;padding-bottom:6px;border-bottom:1px solid var(--sp-border);">' +
                    marketTabsHtml +
                '</div>' +
                '<div class="sp-mkmodal-content" id="spMkmodalContent">' +
                    renderMarketContent(state.marketTab) +
                '</div>' +
                (marketTabsHtml ? '<div style="font-size:.45rem;color:var(--sp-text-dim);text-align:center;padding-top:4px;border-top:1px solid var(--sp-border);margin-top:4px;">Click odds to add to betslip</div>' : '') +
            '</div>';
        modal.hidden = false;
        openTrackedModal('match');
        Array.prototype.forEach.call(modal.querySelectorAll('.sp-team-crest'), function (image) {
            image.addEventListener('error', function () { image.hidden = true; }, { once: true });
        });
        
    }

    function setStatus(text) {
        var el = $('spStatus');
        if (el) el.textContent = text;
    }

    function showToast(msg, isErr) {
        var t = $('spToast');
        if (!t) return;
        t.textContent = msg;
        t.className = 'sp-toast' + (isErr ? ' is-err' : '');
        t.hidden = false;
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { t.hidden = true; }, 2500);
    }

    function currentUser() {
        try {
            var raw = localStorage.getItem('currentUser');
            return raw ? JSON.parse(raw) : {};
        } catch (e) { return {}; }
    }

    function renderBalance() {
        var user = currentUser();
        var el = document.querySelector('[data-wallet-display]');
        if (el && user) el.textContent = money(user.balance || 0);
    }

    function getPlayerSessionToken() {
        try {
            return sessionStorage.getItem('appSessionToken') || localStorage.getItem('appSessionToken') || '';
        } catch (error) {
            console.warn('[SPORT] Could not read player session:', error);
            return '';
        }
    }

    function sportApiRequest(path, options) {
        var token = getPlayerSessionToken();
        if (!token) return Promise.reject(new Error('Sign in to your player account to access sports bets.'));
        options = options || {};
        options.headers = Object.assign({}, options.headers || {}, {
            'Authorization': 'Bearer ' + token
        });
        if (options.body && !options.headers['Content-Type']) options.headers['Content-Type'] = 'application/json';
        return fetch('/api/sport-prediction' + path, options).then(function (response) {
            return response.text().then(function (text) {
                var data;
                try {
                    data = JSON.parse(text);
                } catch (error) {
                    throw new Error('The sports bet service returned an invalid response (' + response.status + ').');
                }
                if (!response.ok || !data.success) {
                    var requestError = new Error(data.message || data.error || 'Sports bet request failed (' + response.status + ').');
                    requestError.status = response.status;
                    requestError.payload = data;
                    throw requestError;
                }
                return data;
            });
        });
    }

    function mapServerSlip(slip) {
        return (slip.selections || []).map(function (selection, index) {
            var createdAt = new Date(slip.created_at).getTime();
            return {
                id: slip.id + '_' + index,
                slipId: slip.id,
                serverId: true,
                label: (selection.market_key ? selection.market_key + ' · ' : '') + selection.pick_label,
                odds: Number(selection.odds_value),
                stake: Number(slip.stake),
                totalOdds: Number(slip.total_odds),
                potentialWin: Number(slip.potential_win),
                ret: index === 0 ? Number(slip.payout || slip.potential_win) : 0,
                cashoutPaid: Number(slip.cashout_paid) || 0,
                cashback: Number(slip.cashback) || 0,
                cashbackLoseCount: Number(slip.cashback_lose_count) || 0,
                matchId: selection.match_id,
                market: selection.market_key,
                pick: selection.pick_key,
                resultPickKey: selection.result_pick_key,
                resultPickLabel: selection.result_pick_label,
                selectionStatus: selection.status,
                homeCode: selection.home_team_code || selection.home_team_name || 'Home',
                awayCode: selection.away_team_code || selection.away_team_name || 'Away',
                leagueCode: selection.league_code || '',
                kickoff: selection.kickoff,
                matchStatus: selection.match_status || '',
                matchPhase: selection.match_phase || '',
                homeScore: selection.home_score,
                awayScore: selection.away_score,
                status: slip.status,
                createdAt: Number.isFinite(createdAt) ? createdAt : Date.now()
            };
        });
    }

    function mapBookingResponse(booking) {
        // Convert booking response to slip format for mapServerSlip
        return {
            id: booking.id,
            selections: booking.selections,
            stake: booking.stake,
            total_odds: booking.total_odds,
            potential_win: booking.potential_win,
            payout: booking.potential_win,
            status: booking.status,
            created_at: booking.created_at
        };
    }

    function loadPlayerBets() {
        if (!getPlayerSessionToken()) {
            state.history = [];
            betHistoryError = '';
            renderRightBar();
            renderSlipPop();
            renderCheckBet();
            return Promise.resolve();
        }
        betHistoryError = '';
        state.history = [];
        renderRightBar();
        renderSlipPop();
        return sportApiRequest('/bets?limit=100').then(function (response) {
            state.history = (response.data || []).reduce(function (all, slip) {
                return all.concat(mapServerSlip(slip));
            }, []);
            var user = currentUser();
            if (user.id && Number.isFinite(Number(response.balance))) {
                user.balance = Number(response.balance);
                try { localStorage.setItem('currentUser', JSON.stringify(user)); } catch (error) {
                    console.warn('[SPORT] Could not update cached player balance:', error);
                }
                renderBalance();
            }
            persistUiState();
            renderRightBar();
            renderSlipPop();
            renderCheckBet();
        }).catch(function (error) {
            betHistoryError = error.message || 'Could not load sports bet history.';
            console.error('[SPORT] Could not load booked sports slips:', error);
            renderCheckBet();
            showToast(error.message, true);
        });
    }

    function cashOutSlip(slipId, button) {
        if (cashoutInProgress[slipId]) return;
        cashoutInProgress[slipId] = true;
        if (button) {
            button.disabled = true;
            button.textContent = 'CHECKING…';
        }
        sportApiRequest('/bets/' + encodeURIComponent(slipId) + '/cashout-quote')
            .then(function (quoteResponse) {
                var quote = Number(quoteResponse.data && quoteResponse.data.amount);
                if (!Number.isFinite(quote) || quote < 0.01) {
                    throw new Error('The server could not provide a valid cash-out quote.');
                }
                var cashoutMargin = Number(quoteResponse.data && quoteResponse.data.margin);
                pendingCashout = { slipId: slipId, quote: quote };
                $('spCashoutQuote').textContent = quote.toFixed(2) + ' ETB';
                $('spCashoutAmount').value = quote.toFixed(2);
                $('spCashoutAmount').max = quote.toFixed(2);
                $('spCashoutMessage').textContent = Number.isFinite(cashoutMargin) && cashoutMargin >= 0
                    ? 'Includes a ' + (cashoutMargin * 100).toFixed(1) + '% cash-out margin.'
                    : 'Cash-out value uses the current settings.';
                $('spCashoutMessage').classList.remove('is-error');
                $('spCashoutConfirm').disabled = false;
                $('spCashoutModal').hidden = false;
                openTrackedModal('cashout');
                $('spCashoutAmount').focus();
            })
            .catch(function (error) {
                console.error('[SPORT] Could not cash out booked slip:', error);
                showToast(error.message || 'Could not cash out this slip.', true);
            })
            .then(function () {
                delete cashoutInProgress[slipId];
                if (button && button.isConnected) {
                    button.disabled = false;
                    button.textContent = 'CASH OUT';
                }
            });
    }

    function closeCashoutModal() {
        var modal = $('spCashoutModal');
        if (modal) modal.hidden = true;
        pendingCashout = null;
        closeTrackedModal('cashout');
    }

    function confirmCashout() {
        if (!pendingCashout) return;
        var slipId = pendingCashout.slipId;
        var quote = pendingCashout.quote;
        var amount = Number($('spCashoutAmount').value);
        var message = $('spCashoutMessage');
        if (!Number.isFinite(amount) || amount < 0.01 || amount > quote ||
            Math.abs(amount * 100 - Math.round(amount * 100)) > 0.0001) {
            message.textContent = 'Enter an amount with up to two decimals, from 0.01 ETB to ' +
                quote.toFixed(2) + ' ETB.';
            message.classList.add('is-error');
            $('spCashoutAmount').focus();
            return;
        }
        if (cashoutInProgress[slipId]) return;
        cashoutInProgress[slipId] = true;
        $('spCashoutConfirm').disabled = true;
        message.textContent = 'Confirming the latest cash-out value…';
        message.classList.remove('is-error');
        var requestId = 'CASHOUT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
        sportApiRequest('/bets/' + encodeURIComponent(slipId) + '/cashout', {
            method: 'POST',
            body: JSON.stringify({ amount: amount, request_id: requestId })
        }).then(function (response) {
            var user = currentUser();
            user.balance = Number(response.data.balance);
            try {
                localStorage.setItem('currentUser', JSON.stringify(user));
            } catch (error) {
                console.warn('[SPORT] Could not update cached player balance after cash-out:', error);
            }
            renderBalance();
            closeCashoutModal();
            return loadPlayerBets().then(function () {
                showToast('Cash-out paid ' + Number(response.data.amount).toFixed(2) + ' ETB.');
            });
        }).catch(function (error) {
            console.error('[SPORT] Could not confirm cash-out:', error);
            var revisedQuote = Number(error.payload && error.payload.data && error.payload.data.amount);
            if (Number.isFinite(revisedQuote) && revisedQuote >= 0.01 && pendingCashout) {
                pendingCashout.quote = revisedQuote;
                $('spCashoutQuote').textContent = revisedQuote.toFixed(2) + ' ETB';
                $('spCashoutAmount').max = revisedQuote.toFixed(2);
                $('spCashoutAmount').value = revisedQuote.toFixed(2);
                message.textContent = 'The offer changed. Review the new amount and confirm again.';
            } else {
                message.textContent = error.message || 'Could not confirm this cash-out.';
            }
            message.classList.add('is-error');
            loadPlayerBets();
        }).then(function () {
            delete cashoutInProgress[slipId];
            if ($('spCashoutModal') && !$('spCashoutModal').hidden) {
                $('spCashoutConfirm').disabled = false;
            }
        });
    }

    function addToWallet(userId, amount, ref, desc) {
        var user = currentUser();
        if (!user || !user.id) return;
        user.balance = (parseFloat(user.balance) || 0) + amount;
        try { localStorage.setItem('currentUser', JSON.stringify(user)); } catch (e) {}
        renderBalance();
    }

    function placeBet() {
        var user = currentUser();
        if (!user || !user.id || !getPlayerSessionToken()) {
            showToast('Please log in to place bets', true);
            return;
        }
        if (bookingInProgress) return;
        if (state.pending.length === 0) {
            showToast('Add a match selection before placing a bet.', true);
            return;
        }
        var stake = parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 0;
        if (stake <= 0) {
            showToast('Enter a valid stake', true);
            return;
        }
        if (!validateSlipStake(stake)) return;
        var selections = getRequestedSelections();
        var fingerprint = JSON.stringify({ stake: stake, selections: selections });
        if (!bookingRequestId || bookingRequestFingerprint !== fingerprint) {
            bookingRequestId = 'SPORT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
            bookingRequestFingerprint = fingerprint;
            bookingPaperId = generateShopBetId();
        }
        openBetReview(stake);
    }

    function generateShopBetId() {
        var value;
        if (window.crypto && window.crypto.getRandomValues) {
            var random = new Uint32Array(1);
            window.crypto.getRandomValues(random);
            value = random[0] % 100000000;
        } else {
            value = Math.floor(Math.random() * 100000000);
        }
        return 'SHOPBETID' + String(value).padStart(8, '0');
    }

    function getRequestedSelections() {
        return state.pending.map(function (selection) {
            return {
                match_id: selection.match.id,
                market_key: selection.market,
                pick_key: selection.pick,
                expected_odds: Number(selection.odds)
            };
        });
    }

    function validateSlipStake(stake) {
        if (window.spStakeLimiter && window.spStakeLimiter.enabled) {
            var limiter = window.spStakeLimiter;
            var limitsDetails = buildStakeLimitsDetails(limiter);
            if (state.pending.length > (limiter.maxSelections || 20)) {
                showStakeViolationModal('Maximum ' + limiter.maxSelections + ' selections allowed per slip', limitsDetails);
                return false;
            }
            if (stake < (limiter.minTotal || 1)) {
                showStakeViolationModal('Minimum total stake is ' + limiter.minTotal + ' ETB', limitsDetails);
                return false;
            }
            if (stake > (limiter.maxTotal || 10000)) {
                showStakeViolationModal('Maximum total stake is ' + limiter.maxTotal + ' ETB', limitsDetails);
                return false;
            }
            for (var i = 0; i < state.pending.length; i++) {
                var selStake = stake / state.pending.length;
                if (selStake < (limiter.minPerSelection || 0.1)) {
                    showStakeViolationModal('Selection ' + (i+1) + ' minimum stake is ' + limiter.minPerSelection + ' ETB', limitsDetails);
                    return false;
                }
                if (selStake > (limiter.maxPerSelection || 5000)) {
                    showStakeViolationModal('Selection ' + (i+1) + ' maximum stake is ' + limiter.maxPerSelection + ' ETB', limitsDetails);
                    return false;
                }
            }
        }
        return true;
    }

    function openBetReview(stake) {
        if (!el.betReviewModal) {
            showToast('Could not open the bet confirmation. Please try again.', true);
            return;
        }
        el.betReviewPaperId.textContent = bookingPaperId;
        el.betReviewPaperCopyStatus.textContent = '';
        var totalOdds = state.pending.reduce(function (total, selection) {
            return total * Number(selection.odds);
        }, 1);
        el.betReviewSummary.innerHTML = '';
        [
            ['Selections', String(state.pending.length)],
            ['Stake', money(stake)],
            ['Possible win', money(stake * totalOdds)]
        ].forEach(function (item) {
            var metric = document.createElement('div');
            var label = document.createElement('span');
            var value = document.createElement('strong');
            label.textContent = item[0];
            value.textContent = item[1];
            metric.appendChild(label);
            metric.appendChild(value);
            el.betReviewSummary.appendChild(metric);
        });
        el.betReviewSelections.innerHTML = '';
        state.pending.forEach(function (selection, index) {
            var row = document.createElement('div');
            row.className = 'sp-bet-review-selection';
            var title = document.createElement('strong');
            title.textContent = (index + 1) + '. ' + selection.match.home.name +
                ' vs ' + selection.match.away.name;
            var detail = document.createElement('span');
            detail.textContent = ' · ' + selection.market + ' · ' + selection.pick +
                ' @ ' + Number(selection.odds).toFixed(2);
            row.appendChild(title);
            row.appendChild(detail);
            el.betReviewSelections.appendChild(row);
        });
        el.betReviewMessage.textContent = '';
        closeSlipPop();
        el.betReviewModal.hidden = false;
        openTrackedModal('bet-review');
    }

    function closeBetReview() {
        if (!el.betReviewModal) return;
        el.betReviewModal.hidden = true;
        closeTrackedModal('bet-review');
        updateTotal();
    }

    function refreshBettingPageAfterBooking() {
        updateTotal();
        var refresh = window.sportPredictionReal && window.sportPredictionReal.refreshMatches;
        if (typeof refresh !== 'function') return;
        Promise.resolve(refresh()).then(function () {
            if ($('page-sport-prediction') !== initializedRoot) return;
            renderSlip();
            renderCenterMatches();
            renderRightBar();
            updateTotal();
        }).catch(function (error) {
            console.error('[SPORT] Could not refresh matches after booking:', error);
            showToast('Bet was completed, but matches could not refresh. Try refreshing the matches.', true);
        });
    }

    async function copyBetReviewPaperId() {
        if (bookingInProgress) return;
        var user = currentUser();
        var stake = parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 0;
        if (!user || !user.id || !getPlayerSessionToken()) {
            el.betReviewPaperCopyStatus.textContent = 'Please log in first';
            return;
        }
        if (!state.pending.length || stake <= 0 || !validateSlipStake(stake)) {
            el.betReviewPaperCopyStatus.textContent = 'Review your selections and stake';
            return;
        }
        var selections = getRequestedSelections();
        var fingerprint = JSON.stringify({ stake: stake, selections: selections });
        if (!bookingRequestId || bookingRequestFingerprint !== fingerprint) {
            bookingRequestId = 'SPORT_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
            bookingRequestFingerprint = fingerprint;
            bookingPaperId = generateShopBetId();
        }
        bookingInProgress = true;
        el.betReviewPaperCopy.disabled = true;
        el.betReviewPaperCopyStatus.textContent = 'Saving Bet ID…';
        el.betReviewMessage.textContent = 'Saving your paper Bet ID so the cashier can find it…';
        updateTotal();
        try {
            var response = await sportApiRequest('/paper-slips', {
                method: 'POST',
                body: JSON.stringify({
                    request_id: bookingRequestId + '_PAPER',
                    paper_slip_id: bookingPaperId,
                    stake: stake,
                    selections: selections
                })
            });
            var paperSlip = response.data;
            bookingPaperId = paperSlip.paper_slip_id || paperSlip.id;
            el.betReviewPaperId.textContent = bookingPaperId;
            state.pending = [];
            bookingRequestId = null;
            bookingRequestFingerprint = '';
            bookingPaperId = null;
            persistUiState();
            renderSlip();
            renderSlipPop();
            renderRightBar();
            closeBetReview();
            refreshBettingPageAfterBooking();
            showPaperSlipConfirmation(paperSlip);
            var copied = await copyTextToClipboard(paperSlip.paper_slip_id || paperSlip.id);
            el.paperSlipCopyStatus.textContent = copied
                ? 'Bet ID saved and copied. Take it to a cashier.'
                : 'Bet ID saved. Use the copy button or select the ID below.';
        } catch (error) {
            console.error('[SPORT] Could not save and copy paper Bet ID:', error);
            el.betReviewPaperCopyStatus.textContent = 'Could not save ID';
            el.betReviewMessage.textContent = error.message || 'Could not save the paper Bet ID. Please try again.';
        } finally {
            bookingInProgress = false;
            updateTotal();
            if (el.betReviewModal && !el.betReviewModal.hidden) {
                el.betReviewOnline.disabled = false;
                el.betReviewPaper.disabled = false;
            }
            if (el.betReviewPaperCopy) el.betReviewPaperCopy.disabled = false;
        }
    }

    function copyTextToClipboard(value) {
        if (navigator.clipboard && window.isSecureContext) {
            return navigator.clipboard.writeText(value).then(function () {
                return true;
            }).catch(function (error) {
                console.warn('[SPORT] Could not copy saved paper Bet ID:', error);
                return false;
            });
        }
        var field = document.createElement('textarea');
        field.value = value;
        field.setAttribute('readonly', '');
        field.style.position = 'fixed';
        field.style.opacity = '0';
        document.body.appendChild(field);
        field.select();
        var copied = false;
        try { copied = document.execCommand('copy'); } catch (error) {
            console.warn('[SPORT] Could not copy saved paper Bet ID:', error);
        }
        field.remove();
        return Promise.resolve(copied);
    }

    function submitReviewedBet(type) {
        if (bookingInProgress || !state.pending.length) return;
        var user = currentUser();
        var stake = parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 0;
        if (!user || !user.id || !getPlayerSessionToken()) {
            el.betReviewMessage.textContent = 'Please log in to place bets.';
            return;
        }
        if (stake <= 0 || !validateSlipStake(stake)) {
            el.betReviewMessage.textContent = 'Enter a valid stake and review the stake limits.';
            return;
        }
        if (type === 'online' && stake > (Number(user.balance) || 0)) {
            el.betReviewMessage.textContent = 'Insufficient balance for this online bet.';
            return;
        }
        bookingInProgress = true;
        updateTotal();
        el.betReviewMessage.textContent = type === 'online'
            ? 'Placing online bet and deducting the stake…'
            : 'Creating paper Bet ID…';
        el.betReviewOnline.disabled = true;
        el.betReviewPaper.disabled = true;
        var requestSelections = getRequestedSelections();
        var endpoint = type === 'online' ? '/bookings' : '/paper-slips';
        var requestBody = type === 'online'
            ? { slip_id: bookingRequestId + '_ONLINE', stake: stake, selections: requestSelections }
            : { request_id: bookingRequestId + '_PAPER', paper_slip_id: bookingPaperId, stake: stake, selections: requestSelections };
        sportApiRequest(endpoint, {
            method: 'POST',
            body: JSON.stringify(requestBody)
        }).then(function (response) {
            if (type === 'online') {
                user.balance = Number(response.data.balance);
                state.history = state.history.filter(function (bet) {
                    return bet.slipId !== response.data.id;
                }).concat(mapServerSlip(mapBookingResponse(response.data)));
                try {
                    localStorage.setItem('currentUser', JSON.stringify(user));
                } catch (error) {
                    console.warn('[SPORT] Could not update cached player balance:', error);
                }
                renderBalance();
            }
            state.pending = [];
            bookingRequestId = null;
            bookingRequestFingerprint = '';
            bookingPaperId = null;
            persistUiState();
            renderSlip();
            renderSlipPop();
            renderRightBar();
            closeBetReview();
            refreshBettingPageAfterBooking();
            if (type === 'online') {
                showToast('Online bet booked. Stake deducted from your balance.');
                loadPlayerBets();
            } else {
                showPaperSlipConfirmation(response.data);
            }
        }).catch(function (error) {
            console.error('[SPORT] Could not ' + (type === 'online' ? 'book online bet:' : 'create paper Bet ID:'), error);
            var priceChange = error.payload && error.payload.code === 'ODDS_CHANGED'
                ? error.payload.odds_changed : null;
            if (Array.isArray(priceChange) && priceChange.length) {
                var priceChanges = [];
                var priceUpdates = [];
                priceChange.forEach(function (change) {
                    var selection = state.pending.find(function (item) {
                        return String(item.match.id) === String(change.match_id) &&
                            item.market === change.market_key && item.pick === change.pick_key;
                    });
                    if (!selection) return;
                    var oldOdds = Number(selection.odds);
                    var newOdds = Number(change.current_odds);
                    if (!Number.isFinite(newOdds) || newOdds <= 1) return;
                    priceChanges.push((selection.match.home.name || 'Home') + ' vs ' +
                        (selection.match.away.name || 'Away') + ': ' + oldOdds.toFixed(2) +
                        ' → ' + newOdds.toFixed(2));
                    priceUpdates.push({ selection: selection, odds: newOdds });
                });
                if (priceChanges.length) {
                    var newPrices = new Map(priceUpdates.map(function (update) {
                        return [update.selection, update.odds];
                    }));
                    var newTotalOdds = state.pending.reduce(function (total, selection) {
                        return total * Number(newPrices.has(selection)
                            ? newPrices.get(selection) : selection.odds);
                    }, 1);
                    var newPossibleWin = stake * newTotalOdds;
                    var accepted = window.confirm('Odds changed:\n\n' + priceChanges.join('\n') +
                        '\n\nNew total odds: ' + newTotalOdds.toFixed(2) +
                        '\nNew possible win: ' + newPossibleWin.toFixed(2) +
                        ' ETB\n\nAccept these odds and place the bet?');
                    if (accepted) {
                        priceUpdates.forEach(function (update) {
                            update.selection.odds = update.odds;
                            update.selection.latestOdds = update.odds;
                            update.selection.oddsChanged = false;
                        });
                        persistUiState();
                        renderSlip();
                        renderSlipPop();
                        renderRightBar();
                        openBetReview(stake);
                    } else {
                        showToast('No bet was placed. Review the updated odds in your slip.', true);
                    }
                    return;
                }
            }
            if (error.payload && error.payload.code === 'PAPER_BET_ID_TAKEN') {
                bookingPaperId = generateShopBetId();
                el.betReviewPaperId.textContent = bookingPaperId;
                el.betReviewMessage.textContent = 'A duplicate ID was detected. A new Bet ID is ready; try again.';
                return;
            }
            // Show stake violation modal for limit errors, toast for others
            var msg = error.message || (type === 'online' ? 'Could not place online bet.' : 'Could not create paper Bet ID.');
            if (msg.toLowerCase().includes('stake') ||
                msg.toLowerCase().includes('limit') ||
                msg.toLowerCase().includes('selection') ||
                msg.toLowerCase().includes('maximum') ||
                msg.toLowerCase().includes('minimum')) {
                // Show the limits the server enforced, fetched fresh so the
                // dialog always matches the current applied settings.
                fetch('/api/sport-own-manage/stake-limiter')
                    .then(function (res) { return res.json(); })
                    .then(function (data) {
                        var settings = data.success ? data.settings : null;
                        showStakeViolationModal(msg, buildStakeLimitsDetails(settings));
                    })
                    .catch(function () {
                        showStakeViolationModal(msg, buildStakeLimitsDetails(null));
                    });
            } else {
                el.betReviewMessage.textContent = msg;
            }
        }).then(function () {
            bookingInProgress = false;
            updateTotal();
            if (el.betReviewModal && !el.betReviewModal.hidden) {
                el.betReviewOnline.disabled = false;
                el.betReviewPaper.disabled = false;
            }
        });
    }

    // Stake violation modal controls live at IIFE scope (not inside init) so
    // placeBet() can reach them: a nested definition caused a ReferenceError and
    // the dialog never appeared when a stake went over the applied limit.
    function showStakeViolationModal(message, details) {
        if (!el.stakeViolationModal) return;
        el.stakeViolationMessage.textContent = message || 'Stake limit exceeded';
        el.stakeViolationDetails.innerHTML = details || '';
        el.stakeViolationModal.hidden = false;
        openTrackedModal('violation');
    }

    function hideStakeViolationModal() {
        if (!el.stakeViolationModal) return;
        el.stakeViolationModal.hidden = true;
        closeTrackedModal('violation');
    }

    // Builds the "current limits" block shown inside the violation dialog so the
    // player immediately sees which limit (and value) blocked the bet.
    function buildStakeLimitsDetails(limiter) {
        var source = limiter || window.spStakeLimiter;
        if (!source || !source.enabled) return '';
        var html = '<div class="sp-violation-limits">';
        if (source.minTotal != null) html += '<div>Min total stake: ' + source.minTotal + ' ETB</div>';
        if (source.maxTotal != null) html += '<div>Max total stake: ' + source.maxTotal + ' ETB</div>';
        if (source.minPerSelection != null) html += '<div>Min per selection: ' + source.minPerSelection + ' ETB</div>';
        if (source.maxPerSelection != null) html += '<div>Max per selection: ' + source.maxPerSelection + ' ETB</div>';
        if (source.maxSelections != null) html += '<div>Max selections: ' + source.maxSelections + '</div>';
        html += '</div>';
        return html;
    }

    // ==================== INITIALIZATION ====================

    function init() {
        var root = $('page-sport-prediction');
        if (!root || initializedRoot === root) return;
        initializedRoot = root;
        ['spMatchModal', 'spBetModal', 'spMatchListModal', 'spCheckBetModal', 'spCashoutModal', 'spPaperSlipModal', 'spBetReviewModal', 'spBetOverlay'].forEach(function (id) {
            var modal = $(id);
            if (modal && modal.parentNode !== document.body) document.body.appendChild(modal);
        });
        loadGameRTPSettings();
        el.slipList = $('spSlipList');
        el.winners = $('spWinners');
        el.stake = $('spStake');
        el.total = $('spTotal');
        el.confirm = $('spConfirm');
        el.clear = $('spClear');
        el.toast = $('spToast');
        el.slipCircle = $('spSlipCircle');
        el.betOverlay = $('spBetOverlay');
        if (el.betOverlay) {
            el.betOverlay.addEventListener('cancel', function (event) {
                event.preventDefault();
                closeSlipPop();
            });
        }
        el.overlayStake = $('spOverlayStake');
        el.overlayConfirm = $('spOverlayConfirm');
        el.overlayClear = $('spOverlayClear');
        el.overlayCancel = $('spOverlayCancel');
        el.slipPopList = $('spSlipPopList');
        el.betReviewModal = $('spBetReviewModal');
        el.betReviewSummary = $('spBetReviewSummary');
        el.betReviewSelections = $('spBetReviewSelections');
        el.betReviewMessage = $('spBetReviewMessage');
        el.betReviewOnline = $('spBetReviewOnline');
        el.betReviewPaper = $('spBetReviewPaper');
        el.betReviewPaperId = $('spBetReviewPaperId');
        el.betReviewPaperCopy = $('spBetReviewPaperCopy');
        el.betReviewPaperCopyStatus = $('spBetReviewPaperCopyStatus');
        el.paperSlipModal = $('spPaperSlipModal');
        el.paperSlipCode = $('spPaperSlipCode');
        el.paperSlipSummary = $('spPaperSlipSummary');
        el.paperSlipSelections = $('spPaperSlipSelections');
        el.paperSlipCopyStatus = $('spPaperSlipCopyStatus');

        var paperSlipClose = $('spPaperSlipClose');
        var paperSlipBackdrop = $('spPaperSlipBackdrop');
        var paperSlipCopy = $('spPaperSlipCopy');
        var betReviewClose = $('spBetReviewClose');
        var betReviewBackdrop = $('spBetReviewBackdrop');
        var betReviewCancel = $('spBetReviewCancel');
        if (paperSlipClose) paperSlipClose.addEventListener('click', closePaperSlipConfirmation);
        if (paperSlipBackdrop) paperSlipBackdrop.addEventListener('click', closePaperSlipConfirmation);
        if (paperSlipCopy) paperSlipCopy.addEventListener('click', copyPaperSlipId);
        if (betReviewClose) betReviewClose.addEventListener('click', closeBetReview);
        if (betReviewBackdrop) betReviewBackdrop.addEventListener('click', closeBetReview);
        if (el.betReviewPaperCopy) el.betReviewPaperCopy.addEventListener('click', copyBetReviewPaperId);
        if (betReviewCancel) betReviewCancel.addEventListener('click', function () {
            closeBetReview();
            openSlipPop();
        });
        if (el.betReviewOnline) el.betReviewOnline.addEventListener('click', function () {
            submitReviewedBet('online');
        });
        if (el.betReviewPaper) el.betReviewPaper.addEventListener('click', function () {
            submitReviewedBet('paper');
        });
        document.addEventListener('keydown', function (event) {
            if (event.key === 'Escape' && el.paperSlipModal && !el.paperSlipModal.hidden) {
                closePaperSlipConfirmation();
            }
            if (event.key === 'Escape' && el.betReviewModal && !el.betReviewModal.hidden) {
                closeBetReview();
            }
        });

        restoreUiState();
        if (el.stake && el.stake.value) {
            try { localStorage.setItem(STAKE_KEY, el.stake.value); } catch (error) {}
        }

        // Stake Limits Modal elements
        el.stakeLimitsBtn = $('spStakeLimitsBtn');
        el.stakeLimitsModal = $('spStakeLimitsModal');
        el.stakeLimitsBody = $('spStakeLimitsBody');
        el.stakeLimitsClose = $('spStakeLimitsClose');
        el.stakeLimitsBackdrop = $('spStakeLimitsBackdrop');

        // Stake Limits Modal handlers
        function showStakeLimitsModal() {
            if (!el.stakeLimitsModal) return;
            el.stakeLimitsBody.innerHTML = '<div class="sp-limits-loading">Loading stake limits&hellip;</div>';
            el.stakeLimitsModal.hidden = false;
            openTrackedModal('limits');

            // Fetch current settings
            fetch('/api/sport-own-manage/stake-limiter')
                .then(function (res) { return res.json(); })
                .then(function (data) {
                    if (!el.stakeLimitsModal) return;
                    var settings = data.success ? data.settings : null;
                    renderStakeLimitsModal(settings || window.spStakeLimiter);
                })
                .catch(function (err) {
                    if (!el.stakeLimitsModal) return;
                    // Fall back to the settings already applied on this page so
                    // the button still reports the limits without a round trip.
                    renderStakeLimitsModal(window.spStakeLimiter || null);
                });
        }

        function hideStakeLimitsModal() {
            if (!el.stakeLimitsModal) return;
            el.stakeLimitsModal.hidden = true;
            closeTrackedModal('limits');
        }

        function renderStakeLimitsModal(settings) {
            if (!el.stakeLimitsBody) return;
            if (!settings || !settings.enabled) {
                el.stakeLimitsBody.innerHTML = '<div class="sp-limits-disabled">Stake limits are not configured or disabled.</div>';
                return;
            }
            var html = '<div class="sp-limits-grid">';
            if (settings.minTotal != null) {
                html += '<div class="sp-limit-row"><span class="sp-limit-label">Minimum Total Stake</span><span class="sp-limit-value">' + settings.minTotal + ' ETB</span></div>';
            }
            if (settings.maxTotal != null) {
                html += '<div class="sp-limit-row"><span class="sp-limit-label">Maximum Total Stake</span><span class="sp-limit-value">' + settings.maxTotal + ' ETB</span></div>';
            }
            if (settings.minPerSelection != null) {
                html += '<div class="sp-limit-row"><span class="sp-limit-label">Minimum Per Selection</span><span class="sp-limit-value">' + settings.minPerSelection + ' ETB</span></div>';
            }
            if (settings.maxPerSelection != null) {
                html += '<div class="sp-limit-row"><span class="sp-limit-label">Maximum Per Selection</span><span class="sp-limit-value">' + settings.maxPerSelection + ' ETB</span></div>';
            }
            if (settings.maxSelections != null) {
                html += '<div class="sp-limit-row"><span class="sp-limit-label">Maximum Selections</span><span class="sp-limit-value">' + settings.maxSelections + '</span></div>';
            }
            html += '</div>';
            if (settings.applyTo) {
                html += '<div class="sp-limits-note">Applied to: ' + settings.applyTo + '</div>';
            }
            el.stakeLimitsBody.innerHTML = html;
        }

        if (el.stakeLimitsBtn) {
            el.stakeLimitsBtn.addEventListener('click', showStakeLimitsModal);
        }
        if (el.stakeLimitsClose) {
            el.stakeLimitsClose.addEventListener('click', hideStakeLimitsModal);
        }
        if (el.stakeLimitsBackdrop) {
            el.stakeLimitsBackdrop.addEventListener('click', hideStakeLimitsModal);
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && el.stakeLimitsModal && !el.stakeLimitsModal.hidden) {
                hideStakeLimitsModal();
            }
        });

        // Stake Violation Modal elements
        el.stakeViolationModal = $('spStakeViolationModal');
        el.stakeViolationBody = $('spStakeViolationBody');
        el.stakeViolationMessage = $('spStakeViolationMessage');
        el.stakeViolationDetails = $('spStakeViolationDetails');
        el.stakeViolationClose = $('spStakeViolationClose');
        el.stakeViolationBackdrop = $('spStakeViolationBackdrop');
        el.stakeViolationOk = $('spStakeViolationOk');

        if (el.stakeViolationClose) {
            el.stakeViolationClose.addEventListener('click', hideStakeViolationModal);
        }
        if (el.stakeViolationBackdrop) {
            el.stakeViolationBackdrop.addEventListener('click', hideStakeViolationModal);
        }
        if (el.stakeViolationOk) {
            el.stakeViolationOk.addEventListener('click', hideStakeViolationModal);
        }
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && el.stakeViolationModal && !el.stakeViolationModal.hidden) {
                hideStakeViolationModal();
            }
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && $('spCheckBetModal') && !$('spCheckBetModal').hidden) {
                closeCheckBetModal();
            }
        });
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape' && $('spCashoutModal') && !$('spCashoutModal').hidden) {
                closeCashoutModal();
            }
        });

        state.matches = [];
        renderSidebar();
        renderCenterMatches();
        renderRightBar();
        loadPlayerBets();
        loadSportPromotions();
        matchPromoIndex = 0;
        renderMatchPromotion();
        setStatus('Loading published matches…');

        if (matchPromoTimer) window.clearInterval(matchPromoTimer);
        matchPromoTimer = window.setInterval(function () {
            if ($('page-sport-prediction') !== root || !state.matches.length) return;
            matchPromoIndex = (matchPromoIndex + 1) % state.matches.length;
            renderMatchPromotion();
        }, 2000);
        if (sportPromoTimer) window.clearInterval(sportPromoTimer);
        sportPromoTimer = window.setInterval(function () {
            var section = $('spCampaignPromoSection');
            if ($('page-sport-prediction') !== root || state.promotions.length <= sportPromotionsPerView() ||
                !section || section.hidden || section.matches(':hover') || section.contains(document.activeElement)) return;
            stepSportPromotion(1);
        }, 6000);
        if (!sportPromoResizeHandler) {
            sportPromoResizeHandler = function () {
                if (sportPromoResizeTimer) window.clearTimeout(sportPromoResizeTimer);
                sportPromoResizeTimer = window.setTimeout(function () {
                    if ($('page-sport-prediction') && state.promotions.length) renderSportPromotion();
                }, 120);
            };
            window.addEventListener('resize', sportPromoResizeHandler);
        }
        document.addEventListener('click', function (e) {
            if ($('page-sport-prediction') !== root) return;
            var cashoutButton = e.target.closest('[data-cashout-slip]');
            if (cashoutButton) {
                e.preventDefault();
                cashOutSlip(cashoutButton.getAttribute('data-cashout-slip'), cashoutButton);
                return;
            }
            if (e.target.closest('#spCashoutClose') || e.target.closest('#spCashoutCancel') ||
                e.target.closest('#spCashoutBackdrop')) {
                closeCashoutModal();
                return;
            }
            if (e.target.closest('#spCashoutConfirm')) {
                confirmCashout();
                return;
            }
            if (e.target.closest('#spCheckBetClose') || e.target.closest('#spCheckBetBackdrop')) {
                closeCheckBetModal();
                return;
            }
            if (e.target.closest('#spCheckBetRefresh')) {
                refreshCheckBetHistory();
                return;
            }
            var checkBetTab = e.target.closest('[data-check-bet-tab]');
            if (checkBetTab) {
                state.checkBetTab = checkBetTab.getAttribute('data-check-bet-tab') || 'all';
                renderCheckBet();
                return;
            }
            var mobileAction = e.target.closest('[data-mobile-action]');
            if (mobileAction) {
                if (mobileAction.getAttribute('data-mobile-action') === 'check-bet') {
                    var checkRightbar = $('spRightbar');
                    var checkRightbarToggle = $('spRightbarToggle');
                    if (checkRightbar) checkRightbar.classList.remove('open');
                    if (checkRightbarToggle) checkRightbarToggle.setAttribute('aria-expanded', 'false');
                    openCheckBetModal();
                } else if (mobileAction.getAttribute('data-mobile-action') === 'search-event') {
                    var rightbar = $('spRightbar');
                    var rightbarToggle = $('spRightbarToggle');
                    if (rightbar) rightbar.classList.add('open');
                    if (rightbarToggle) rightbarToggle.setAttribute('aria-expanded', 'true');
                    state.sideTab = 'football';
                    state.selectedSport = null;
                    state.selectedLeague = null;
                    state.selectedMatchId = null;
                    state.dateFilter = 'all';
                    renderSidebar();
                    renderCenterMatches();
                    window.setTimeout(function () {
                        var search = $('spSearchInput');
                        if (search) search.focus();
                    }, 0);
                } else {
                    var rightbarForTab = $('spRightbar');
                    var rightbarToggleForTab = $('spRightbarToggle');
                    if (rightbarForTab) rightbarForTab.classList.add('open');
                    if (rightbarToggleForTab) rightbarToggleForTab.setAttribute('aria-expanded', 'true');
                }
                return;
            }
            if (e.target.closest('#spCampaignPromoPrev')) {
                stepSportPromotion(-1);
                return;
            }
            if (e.target.closest('#spCampaignPromoNext')) {
                stepSportPromotion(1);
                return;
            }
            var dateFilter = e.target.closest('#spDateFilters [data-filter]');
            if (dateFilter) {
                state.dateFilter = dateFilter.getAttribute('data-filter') || 'all';
                state.sideTab = 'football';
                state.selectedMatchId = null;
                markSideTabMatchesRead('football');
                persistUiState();
                renderSidebar();
                renderCenterMatches();
                return;
            }
            // Side nav tabs
            var sideTab = e.target.closest('.sp-side-tab');
            if (sideTab) {
                state.sideTab = sideTab.getAttribute('data-side');
                state.selectedMatchId = null;
                markSideTabMatchesRead(state.sideTab);
                persistUiState();
                renderSidebar();
                renderCenterMatches();
                renderRightBar();
                return;
            }
            // Sport category filters
            var sportTab = e.target.closest('#spSportSubList .sp-sub-tab');
            if (sportTab) {
                state.selectedSport = sportTab.getAttribute('data-sport') || null;
                state.selectedMatchId = null;
                // A sport change can invalidate the league filter; reset it.
                state.selectedLeague = null;
                if (state.sideTab === 'football') markSideTabMatchesRead('football');
                persistUiState();
                renderSidebar();
                renderCenterMatches();
                return;
            }
            // League filters
            var subTab = e.target.closest('.sp-sub-tab');
            if (subTab) {
                state.selectedLeague = subTab.getAttribute('data-league');
                state.selectedMatchId = null;
                if (state.sideTab === 'football') markSideTabMatchesRead('football');
                persistUiState();
                renderSidebar();
                renderCenterMatches();
                return;
            }
            // League group toggle
            var toggle = e.target.closest('.sp-league-group-toggle');
            if (toggle) {
                var rows = toggle.closest('.sp-league-group').querySelector('.sp-match-rows');
                if (rows) rows.hidden = !rows.hidden;
                toggle.textContent = rows.hidden ? '+' : '-';
                return;
            }
            // Search input
            if (e.target.closest('#spSearchInput')) { return; }
            var stadiumOddsButton = e.target.closest('[data-stadium-odds-id]');
            if (stadiumOddsButton) {
                var oddsMatch = state.matches.find(function (match) {
                    return String(match.id) === stadiumOddsButton.getAttribute('data-stadium-odds-id');
                });
                if (oddsMatch) showMatchModal(oddsMatch);
                return;
            }
            // Search item click
            var searchItem = e.target.closest('.sp-search-item');
            if (searchItem) {
                var matchId = searchItem.getAttribute('data-match-id');
                var m = state.matches.find(function (m) { return String(m.id) === matchId; });
                if (m) {
                    state.searchQuery = '';
                    $('spSearchInput').value = '';
                    renderSearchResults();
                    var searchRightbar = $('spRightbar');
                    var searchRightbarToggle = $('spRightbarToggle');
                    if (searchRightbar) searchRightbar.classList.remove('open');
                    if (searchRightbarToggle) searchRightbarToggle.setAttribute('aria-expanded', 'false');
                    state.sideTab = 'football';
                    state.selectedSport = m.sport || null;
                    state.selectedLeague = m.leagueCode;
                    state.selectedMatchId = m.id;
                    state.dateFilter = 'all';
                    state.selectedIdx = state.matches.indexOf(m);
                    selectStadiumMatch(m);
                    markSideTabMatchesRead('football');
                    renderSidebar();
                    renderCenterMatches();
                    renderRightBar();
                    // Scroll to match
                    var row = Array.prototype.find.call(document.querySelectorAll('.sp-match-row'), function (item) {
                        return item.getAttribute('data-match-id') === String(m.id);
                    });
                    if (row) row.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
                return;
            }
            var closeMatchMarkets = e.target.closest('[data-sp-close-match]');
            if (closeMatchMarkets) {
                state.expandedMatchId = null;
                state.expandedMarketFilter = 'ALL';
                renderCenterMatches();
                return;
            }
            var inlineMarketFilter = e.target.closest('[data-sp-market-filter]');
            if (inlineMarketFilter) {
                state.expandedMarketFilter = inlineMarketFilter.getAttribute('data-sp-market-filter') || 'ALL';
                renderCenterMatches();
                return;
            }
            // Odds cell click
            var oddCell = e.target.closest('.sp-odd-cell');
            if (oddCell) {
                var matchId = oddCell.getAttribute('data-match-id');
                var match = state.matches.find(function (m) { return String(m.id) === matchId; });
                if (!match) return;
                selectStadiumMatch(match);
                var pick = oddCell.getAttribute('data-pick');
                var market = oddCell.getAttribute('data-market') || 'winner';
                var label = oddCell.getAttribute('data-label');
                var odds = parseFloat(oddCell.getAttribute('data-odds'));

                var existingIndex = state.pending.findIndex(function (selection) {
                    return String(selection.match.id) === String(match.id);
                });

                if (existingIndex >= 0) {
                    var existingSelection = state.pending[existingIndex];
                    if (String(existingSelection.market || 'winner') === String(market) &&
                        String(existingSelection.pick) === String(pick)) {
                        state.pending.splice(existingIndex, 1);
                        showToast('Removed: ' + label);
                    } else {
                        state.pending[existingIndex] = {
                            match: match,
                            market: market,
                            pick: pick,
                            label: label,
                            odds: odds,
                            stake: parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 10
                        };
                        showToast('Changed: ' + label);
                    }
                } else {
                    var activeMaxSelections = window.spStakeLimiter && window.spStakeLimiter.enabled
                        ? (Number(window.spStakeLimiter.maxSelections) || MAX_BETS)
                        : MAX_BETS;
                    if (state.pending.length >= activeMaxSelections) {
                        showToast('Maximum ' + activeMaxSelections + ' selections per slip', true);
                        return;
                    }
                    state.pending.push({
                        match: match,
                        market: market,
                        pick: pick,
                        label: label,
                        odds: odds,
                        stake: parseFloat($('spStake').value) || parseFloat($('spOverlayStake').value) || 10
                    });
                    showToast('Added: ' + label);
                }
                state.expandedMatchId = null;
                state.expandedMarketFilter = 'ALL';
                persistUiState();
                renderSlip();
                renderSlipPop();
                renderRightBar();
                renderCenterMatches();
                renderMatchPromotion();
                if (state.modalMatchId && String(state.modalMatchId) === String(match.id)) {
                    var matchModal = $('spMatchModal');
                    if (matchModal) matchModal.hidden = true;
                    state.modalMatchId = null;
                    closeTrackedModal('match');
                }
                return;
            }
            // Remove pending selection
            var removeBtn = e.target.closest('[data-remove]');
            if (removeBtn) {
                var i = parseInt(removeBtn.getAttribute('data-remove'), 10);
                state.pending.splice(i, 1);
                persistUiState();
                renderSlip();
                renderSlipPop();
                renderRightBar();
                renderCenterMatches();
                renderMatchPromotion();
                return;
            }
            // Remove booking bet
            var removeBetBtn = e.target.closest('[data-remove-bet]');
            if (removeBetBtn) {
                var betId = removeBetBtn.getAttribute('data-remove-bet');
                var bet = state.history.find(function (b) { return String(b.id) === String(betId); });
                if (bet) {
                    bet.status = 'cancelled';
                    persistUiState();
                    renderBooking();
                    renderSlipPop();
                    renderRightBar();
                    showToast('Bet cancelled');
                }
                return;
            }
            // Bet slip row click -> detail modal
            var slipRow = e.target.closest('.sp-slip-row[data-bet-id]');
            if (slipRow && !e.target.closest('[data-remove-bet]')) {
                var betId = slipRow.getAttribute('data-bet-id');
                var h = state.history.find(function (b) { return String(b.id) === String(betId); });
                if (h) {
                    var bookedSlipId = String(h.slipId || h.id);
                    var bookedSlipBets = state.history.filter(function (bet) {
                        return String(bet.slipId || bet.id) === bookedSlipId;
                    });
                    var openSlipIds = [];
                    state.history.filter(function (bet) { return bet.status === 'open'; }).forEach(function (bet) {
                        var id = String(bet.slipId || bet.id);
                        if (openSlipIds.indexOf(id) === -1) openSlipIds.push(id);
                    });
                    showSlipDetailModal(bookedSlipBets, openSlipIds.reverse().indexOf(bookedSlipId) + 1);
                    closeSlipPop();
                }
                return;
            }
            // Slip group row click -> detail modal
            var slipGroupRow = e.target.closest('.sp-slipgroup-row[data-slip-id]');
            if (slipGroupRow) {
                var slipId = slipGroupRow.getAttribute('data-slip-id');
                var betsInSlip = state.history.filter(function (b) {
                    return String(b.slipId || b.id) === String(slipId);
                });
                if (betsInSlip.length > 0) {
                    var allSlipIds = [];
                    var filter = state.slipTab === 'history' ? 'won' : state.slipTab;
                    var filteredBets = state.history.filter(function (h) { return h.status === filter; });
                    filteredBets.forEach(function (h) {
                        var sid = String(h.slipId || h.id);
                        if (!allSlipIds.includes(sid)) allSlipIds.push(sid);
                    });
                    allSlipIds.reverse();
                    var slipNumber = allSlipIds.indexOf(String(slipId)) + 1;
                    showSlipDetailModal(betsInSlip, slipNumber);
                    closeSlipPop();
                }
                return;
            }
            // Match row click -> expand its markets directly in the fixture list.
            var matchRow = e.target.closest('.sp-match-row');
            if (matchRow && !e.target.closest('.sp-odd-cell') && !e.target.closest('.sp-match-markets')) {
                var matchId = matchRow.getAttribute('data-match-id');
                var match = state.matches.find(function (m) { return String(m.id) === matchId; });
                if (match) {
                    state.expandedMatchId = String(state.expandedMatchId) === String(matchId) ? null : matchId;
                    state.expandedMarketFilter = 'ALL';
                    state.selectedIdx = state.matches.indexOf(match);
                    selectStadiumMatch(match);
                    renderCenterMatches();
                }
                return;
            }
            // Confirm / clear
            if (e.target.closest('#spConfirm') || e.target.closest('#spOverlayConfirm')) {
                placeBet();
                return;
            }
            if (e.target.closest('#spClear') || e.target.closest('#spOverlayClear')) {
                state.pending = [];
                persistUiState();
                renderSlip();
                renderSlipPop();
                renderRightBar();
                renderCenterMatches();
                renderMatchPromotion();
                if (state.modalMatchId) {
                    var clearModalMatch = state.matches.find(function (match) {
                        return String(match.id) === String(state.modalMatchId);
                    });
                    if (clearModalMatch) showMatchModal(clearModalMatch);
                }
                return;
            }
            // Modal close
            if (e.target.closest('#spModalClose') || e.target.closest('#spModalBackdrop')) {
                var modal = $('spBetModal');
                if (modal) modal.hidden = true;
                stopCashoutPreviewRetry();
                closeTrackedModal('bet');
                return;
            }
            // Match modal close (close button or backdrop)
            if (e.target.closest('#spMatchModalClose')) {
                var modal = $('spMatchModal');
                if (modal) {
                    modal.hidden = true;
                    state.modalMatchId = null;
                }
                closeTrackedModal('match');
                return;
            }
            if (e.target.id === 'spMatchModalBackdrop' || e.target.closest('#spMatchModalBackdrop')) {
                var modal = $('spMatchModal');
                if (modal) {
                    modal.hidden = true;
                    state.modalMatchId = null;
                }
                closeTrackedModal('match');
                return;
            }
            // Market tab click in match modal
            var mkTab = e.target.closest('.sp-mkmodal-tab');
            if (mkTab) {
                var marketKey = mkTab.getAttribute('data-market');
                if (marketKey && state.modalMatchId) {
                    state.marketTab = marketKey;
                    var match = state.matches.find(function(m) {
                        return String(m.id) === String(state.modalMatchId);
                    });
                    if (match) {
                        showMatchModal(match);
                    }
                }
                return;
            }
            // Click outside modal card to close
            if (e.target.closest('#spMatchModal') && !e.target.closest('.sp-modal-card')) {
                var modal = $('spMatchModal');
                if (modal) {
                    modal.hidden = true;
                    state.modalMatchId = null;
                    closeTrackedModal('match');
                }
                return;
            }
            // Slip circle
            if (e.target.closest('#spSlipCircle')) {
                openSlipPop();
                return;
            }

            // Mobile dock betslip bar
            if (e.target.closest('#spDock')) {
                openSlipPop();
                return;
            }
            // Overlay cancel
            if (e.target.closest('#spOverlayCancel')) {
                closeSlipPop();
                return;
            }
            // Click outside overlay to close
            if (e.target.closest('#spBetOverlay') && !e.target.closest('.sp-slip-pop-card')) {
                closeSlipPop();
                return;
            }
            // Slip tab in popup
            var slipTabBtn = e.target.closest('.sp-slip-tab');
            if (slipTabBtn) {
                state.slipTab = slipTabBtn.getAttribute('data-tab');
                persistUiState();
                renderRightBar();
                renderSlipPop();
                return;
            }
        });

        // Search input
        var searchInput = $('spSearchInput');
        if (searchInput) {
            searchInput.addEventListener('input', function () {
                state.searchQuery = searchInput.value;
                state.selectedMatchId = null;
                renderSearchResults();
                renderCenterMatches();
            });
        }

        // Sidebar toggles (mobile/tablet)
        var sidebarToggle = $('spSidebarToggle');
        var rightbarToggle = $('spRightbarToggle');
        var sidebar = $('spSidebar');
        var rightbar = $('spRightbar');
        if (sidebarToggle && sidebar) {
            sidebarToggle.addEventListener('click', function () {
                var isOpen = sidebar.classList.toggle('open');
                sidebarToggle.setAttribute('aria-expanded', isOpen);
                if (isOpen && rightbar) rightbar.classList.remove('open');
            });
        }
        if (rightbarToggle && rightbar) {
            rightbarToggle.addEventListener('click', function () {
                var isOpen = rightbar.classList.toggle('open');
                rightbarToggle.setAttribute('aria-expanded', isOpen);
                if (isOpen && sidebar) sidebar.classList.remove('open');
            });
        }
        // Close sidebars when clicking outside
        document.addEventListener('click', function (e) {
            if ($('page-sport-prediction') !== root) return;
            if (sidebar && sidebar.classList.contains('open') && !sidebar.contains(e.target) && !sidebarToggle.contains(e.target)) {
                sidebar.classList.remove('open');
                sidebarToggle.setAttribute('aria-expanded', 'false');
            }
            if (rightbar && rightbar.classList.contains('open') && !rightbar.contains(e.target) &&
                !rightbarToggle.contains(e.target) && !e.target.closest('[data-mobile-action]')) {
                rightbar.classList.remove('open');
                rightbarToggle.setAttribute('aria-expanded', 'false');
            }
        });

        // Close sidebars on resize to desktop
        window.addEventListener('resize', function () {
            renderDock();
            if (window.innerWidth > 1100) {
                if (sidebar) sidebar.classList.remove('open');
                if (rightbar) rightbar.classList.remove('open');
                if (sidebarToggle) sidebarToggle.setAttribute('aria-expanded', 'false');
                if (rightbarToggle) rightbarToggle.setAttribute('aria-expanded', 'false');
            }
        });

        // Show/hide the mobile dock when crossing the mobile breakpoint
        if (mqlMobile.addEventListener) {
            mqlMobile.addEventListener('change', renderDock);
        } else if (mqlMobile.addListener) {
            mqlMobile.addListener(renderDock);
        }

        // Stake input
        if (el.stake) {
            el.stake.addEventListener('input', function () {
                updateTotal();
                if (el.overlayStake) el.overlayStake.value = el.stake.value;
                persistUiState();
                try { localStorage.setItem(STAKE_KEY, el.stake.value); } catch (error) {}
            });
        }
        if (el.overlayStake) {
            el.overlayStake.addEventListener('input', function () {
                updateOverlayTotal();
                if (el.stake) el.stake.value = el.overlayStake.value;
                persistUiState();
            });
        }
    }

    function setPublishedMatches(matches) {
        var previousOdds = Object.create(null);
        state.matches.forEach(function (match) {
            (match.odds || []).forEach(function (odd) {
                previousOdds[String(match.id) + ':' + String(odd.market_key) + ':' + String(odd.pick_key)] =
                    Number(odd.odds_value);
            });
        });
        matches.forEach(function (match) {
            if (!match.liveBettingEnabled || !isLiveMatch(match)) return;
            (match.odds || []).forEach(function (odd) {
                var key = String(match.id) + ':' + String(odd.market_key) + ':' + String(odd.pick_key);
                var oldValue = previousOdds[key];
                var newValue = Number(odd.odds_value);
                var changed = Number.isFinite(oldValue) && Number.isFinite(newValue) &&
                    Math.abs(newValue - oldValue) >= 0.005;
                if (!changed && Number(odd.is_auto_adjusted) === 1 &&
                    odd.previous_odds_value != null && odd.updated_at) {
                    var updatedAt = new Date(odd.updated_at).getTime();
                    var previousValue = Number(odd.previous_odds_value);
                    changed = Number.isFinite(updatedAt) && Date.now() - updatedAt <= 3000 &&
                        Date.now() >= updatedAt && Number.isFinite(previousValue) &&
                        Math.abs(previousValue - newValue) >= 0.005;
                    if (changed) oldValue = previousValue;
                }
                odd.odds_direction = changed ? (newValue > oldValue ? 'up' : 'down') : '';
                if (!odd.odds_direction) return;
                if (oddsAnimationTimers[key]) window.clearTimeout(oddsAnimationTimers[key]);
                oddsAnimationTimers[key] = window.setTimeout(function () {
                    delete oddsAnimationTimers[key];
                    state.matches.forEach(function (currentMatch) {
                        if (String(currentMatch.id) !== String(match.id)) return;
                        (currentMatch.odds || []).forEach(function (currentOdd) {
                            if (String(currentMatch.id) + ':' + String(currentOdd.market_key) + ':' +
                                String(currentOdd.pick_key) === key) currentOdd.odds_direction = '';
                        });
                    });
                    renderCenterMatches();
                    var modal = $('spMatchModal');
                    var modalMatch = state.matches.find(function (item) {
                        return String(item.id) === String(match.id);
                    });
                    if (modal && !modal.hidden && modalMatch) showMatchModal(modalMatch);
                }, 3000);
            });
        });
        state.matches = matches;
        state.pending = state.pending.map(function (selection) {
            var match = state.matches.find(function (item) {
                return String(item.id) === String(selection.match.id);
            });
            if (!match) return null;
            var odd = matchOdds(match, selection.market || 'winner').find(function (item) {
                return String(item.pick_key) === String(selection.pick);
            });
            if (!odd) return null;
            selection.match = match;
            selection.latestOdds = Number(odd.odds_value);
            selection.oddsChanged = Math.abs(selection.latestOdds - Number(selection.odds)) >= 0.005;
            selection.label = odd.pick_label || selection.label;
            return selection;
        }).filter(Boolean);
        if (state.selectedSport && !state.matches.some(function (match) {
            return (match.sport || 'football') === state.selectedSport;
        })) {
            state.selectedSport = null;
        }
        if (state.selectedLeague && !state.matches.some(function (match) {
            return match.leagueCode === state.selectedLeague;
        })) {
            state.selectedLeague = null;
        }
        state.pending = state.pending.filter(function (selection) {
            return state.matches.some(function (match) {
                return String(match.id) === String(selection.match.id);
            });
        });
        state.selectedIdx = state.matches.length ?
            Math.min(state.selectedIdx, state.matches.length - 1) : 0;
        if (state.modalMatchId && !state.matches.some(function (match) {
            return String(match.id) === String(state.modalMatchId);
        })) {
            var modal = $('spMatchModal');
            if (modal) modal.hidden = true;
            state.modalMatchId = null;
            closeTrackedModal('match');
        }
        markSideTabMatchesRead(state.sideTab);
        renderSidebar();
        renderCenterMatches();
        renderRightBar();
        renderSearchResults();
        if (!state.matches.length || matchPromoIndex >= state.matches.length) matchPromoIndex = 0;
        renderMatchPromotion();
        persistUiState();
    }

    // Expose init for router
    window.sportPredictionInit = init;
    window.sportPredictionApp = {
        setPublishedMatches: setPublishedMatches,
        setStatus: setStatus,
        refreshBets: loadPlayerBets,
        refreshCashoutPreview: refreshOpenSlipCashoutPreview,
        openSlip: function(tab) {
            if (!$('page-sport-prediction')) return false;
            if (['open', 'won', 'lost', 'history'].indexOf(tab) >= 0) {
                state.slipTab = tab;
            }
            openSlipPop();
            return true;
        },
        setStakeLimiter: function(settings) {
            if (!settings || !settings.enabled) {
                window.spStakeLimiter = null;
                return;
            }
            window.spStakeLimiter = settings;
            console.log('[SPORT] Stake Limiter settings received:', settings);
        },
        setCashbackAdjuster: function(settings) {
            if (!settings || !settings.enabled) {
                window.spCashbackAdjuster = null;
                return;
            }
            window.spCashbackAdjuster = settings;
            console.log('[SPORT] Cashback Adjuster settings received:', settings);
        }
    };

    // Listen for router pageLoaded event
    window.addEventListener('pageLoaded', function (e) {
        if (e.detail && e.detail.page === 'sport-prediction') {
            init();
        } else if (e.detail) {
            stopCashoutPreviewRetry();
            if (matchPromoTimer) window.clearInterval(matchPromoTimer);
            if (sportPromoTimer) window.clearInterval(sportPromoTimer);
            if (sportPromoResetTimer) window.clearTimeout(sportPromoResetTimer);
            matchPromoTimer = null;
            sportPromoTimer = null;
            sportPromoResetTimer = null;
            ['spBetOverlay', 'spBetModal', 'spMatchModal', 'spMatchListModal', 'spCheckBetModal', 'spPaperSlipModal', 'spBetReviewModal'].forEach(function (id) {
                var modal = $(id);
                if (modal) modal.remove();
            });
            state.modalMatchId = null;
            closeTrackedModal('slip');
            closeTrackedModal('bet-review');
            closeTrackedModal('paper-slip');
            closeTrackedModal('check-bet');
            closeTrackedModal('bet');
            closeTrackedModal('match');
            closeTrackedModal('limits');
            closeTrackedModal('violation');
        }
    });

    // Also try auto-init if DOM is already ready
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
