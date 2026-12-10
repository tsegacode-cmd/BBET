const express = require('express');
const crypto = require('crypto');
const path = require('path');
const authToken = require('./auth-token');
const cache = require('./optional-cache');
const storage = require('./object-storage');
const { pool: db } = require('../database/db');

const router = express.Router();
const ADMIN_ROLES = new Set(['superroot', 'admin']);
const MAX_LOGO_BYTES = 2_000_000;
const RETIRED_SITE_NAMES = new Set([
    'gobez games',
    'gobes games',
    'gobez',
    'gobes',
    'kasa games',
    'kassa games',
    'kasa',
    'kassa'
]);
const DEFAULT_NAVIGATION_LABELS = {
    home: 'Home',
    bingo: 'Bingo',
    'speed-bingo': 'Speed Bingo',
    'spin-win': 'Spin & Win',
    'spin-win-vr': 'Spin Win Roulette',
    leaderboard: 'Leaderboard',
    'sport-prediction': 'Sport Prediction',
    sportbet: 'Sport Bet',
    'virtual-casino': 'Virtual Casino',
    'slot-machine-casino': 'Slot Machine Casino',
    lucky: 'Drink',
    fund: 'ETB Fund',
    keshkesh: 'Keshkesh',
    'fast-keno': 'Fast Keno',
    'red-keno': 'Red Keno',
    'boom-mines': 'Boom Mines',
    'virtual-football': 'Virtual Football',
    'virtual-sports': 'Virtual Sports',
    virtuals: 'Virtuals',
    plinko: 'Plinko',
    'plinko-cup': 'Plinko Cup',
    'ptop-game': 'PTOP Game',
    minesweeper: 'Minesweeper',
    referral: 'Referral',
    'how-to-play': 'How to Play',
    promotions: 'Promotions',
    'free-gift': 'Free Gift',
    'free-spin': 'Free Spin',
    'bingo-bonus': 'Bingo Bonus',
    'daily-gift': 'Daily Streak',
    'cashback-bonus': 'Cashback Bonus',
    'promo-code': 'Promo Code',
    'level-bingo': 'Level Bingo',
    'games-menu': 'Games',
    'bonus-menu': 'Bonus',
    profile: 'Profile',
    refresh: 'Refresh',
    back: 'Back to Home'
};
const DEFAULTS = {
    siteName: '',
    siteTagline: 'Play Smart. Win Big.',
    logoPath: '/media/logo22.png',
    countryIso: 'ET',
    showCountryFlag: true,
    faviconPath: '/media/logo22.png',
    poweredByName: '',
    responsiblePlayText: 'Adults 21+ only. Play responsibly and within your limits.',
    footerLegalText: '',
    responsiblePlayAge: 21,
    copyrightYear: 2024,
    webAppVersion: '1.0.0',
    showWebAppVersion: true,
    homeTickerDurationSeconds: 28,
    homeShowLeaderboardTicker: false,
    homeShowLeaderboardPrizePool: true,
    homeShowLeaderboardStats: true,
    supportTelegram: '',
    supportWhatsApp: '',
    supportLinkedIn: '',
    supportEmail: ''
};

async function tableColumns(tableName) {
    const result = await db.query(
        `SELECT column_name
         FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = $1
         ORDER BY ordinal_position`,
        [tableName]
    );
    return new Set(result.rows.map(row => row.column_name));
}

async function addColumnIfMissing(tableName, columnName, definition) {
    const columns = await tableColumns(tableName);
    if (!columns.has(columnName)) {
        await db.query(`ALTER TABLE ${tableName} ADD COLUMN IF NOT EXISTS ${columnName} ${definition}`);
    }
}

const ready = (async () => {
    await db.query(`
        CREATE TABLE IF NOT EXISTS site_brand_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            site_name TEXT NOT NULL,
            site_tagline TEXT NOT NULL DEFAULT 'Play Smart. Win Big.',
            logo_path TEXT NOT NULL,
            favicon_path TEXT NOT NULL DEFAULT '/media/logo22.png',
            powered_by_name TEXT NOT NULL DEFAULT '',
            responsible_play_text TEXT NOT NULL,
            footer_legal_text TEXT NOT NULL DEFAULT '',
            responsible_play_age INTEGER NOT NULL DEFAULT 21,
            copyright_year INTEGER NOT NULL DEFAULT 2024,
            web_app_version TEXT NOT NULL DEFAULT '1.0.0',
            show_web_app_version BOOLEAN NOT NULL DEFAULT TRUE,
            home_ticker_duration_seconds INTEGER NOT NULL DEFAULT 28,
            home_show_leaderboard_ticker BOOLEAN NOT NULL DEFAULT FALSE,
            home_show_leaderboard_prize_pool BOOLEAN NOT NULL DEFAULT TRUE,
            home_show_leaderboard_stats BOOLEAN NOT NULL DEFAULT TRUE,
            support_telegram TEXT NOT NULL DEFAULT '',
            support_whatsapp TEXT NOT NULL DEFAULT '',
            support_linkedin TEXT NOT NULL DEFAULT '',
            support_email TEXT NOT NULL DEFAULT '',
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS site_navigation_labels (
            menu_key TEXT PRIMARY KEY,
            label TEXT NOT NULL,
            updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
        )
    `);

    await addColumnIfMissing('site_brand_settings', 'site_tagline', "TEXT NOT NULL DEFAULT 'Play Smart. Win Big.'");
    await addColumnIfMissing('site_brand_settings', 'country_iso', "TEXT NOT NULL DEFAULT 'ET'");
    await addColumnIfMissing('site_brand_settings', 'show_country_flag', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('site_brand_settings', 'favicon_path', "TEXT NOT NULL DEFAULT '/media/logo22.png'");
    await addColumnIfMissing('site_brand_settings', 'powered_by_name', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('site_brand_settings', 'footer_legal_text', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('site_brand_settings', 'responsible_play_age', 'INTEGER NOT NULL DEFAULT 21');
    await addColumnIfMissing('site_brand_settings', 'copyright_year', 'INTEGER NOT NULL DEFAULT 2024');
    await addColumnIfMissing('site_brand_settings', 'web_app_version', "TEXT NOT NULL DEFAULT '1.0.0'");
    await addColumnIfMissing('site_brand_settings', 'show_web_app_version', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('site_brand_settings', 'home_ticker_duration_seconds', 'INTEGER NOT NULL DEFAULT 28');
    await addColumnIfMissing('site_brand_settings', 'home_show_leaderboard_ticker', 'BOOLEAN NOT NULL DEFAULT FALSE');
    await addColumnIfMissing('site_brand_settings', 'home_show_leaderboard_prize_pool', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('site_brand_settings', 'home_show_leaderboard_stats', 'BOOLEAN NOT NULL DEFAULT TRUE');
    await addColumnIfMissing('site_brand_settings', 'support_telegram', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('site_brand_settings', 'support_whatsapp', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('site_brand_settings', 'support_linkedin', "TEXT NOT NULL DEFAULT ''");
    await addColumnIfMissing('site_brand_settings', 'support_email', "TEXT NOT NULL DEFAULT ''");

    await db.query(
        `INSERT INTO site_brand_settings
         (id, site_name, site_tagline, logo_path, favicon_path, responsible_play_text, footer_legal_text,
          responsible_play_age, copyright_year, web_app_version, home_ticker_duration_seconds,
          home_show_leaderboard_ticker, home_show_leaderboard_prize_pool, home_show_leaderboard_stats)
         VALUES (1,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO NOTHING`,
        [
            DEFAULTS.siteName, DEFAULTS.siteTagline, DEFAULTS.logoPath, DEFAULTS.faviconPath,
            DEFAULTS.responsiblePlayText, DEFAULTS.footerLegalText, DEFAULTS.responsiblePlayAge,
            DEFAULTS.copyrightYear, DEFAULTS.webAppVersion, DEFAULTS.homeTickerDurationSeconds,
            DEFAULTS.homeShowLeaderboardTicker, DEFAULTS.homeShowLeaderboardPrizePool, DEFAULTS.homeShowLeaderboardStats
        ]
    );
    const retired = Array.from(RETIRED_SITE_NAMES);
    await db.query(
        `UPDATE site_brand_settings
         SET site_name=$1, updated_at=CURRENT_TIMESTAMP
         WHERE id=1 AND LOWER(TRIM(site_name)) = ANY($2::text[])`,
        [DEFAULTS.siteName, retired]
    );
    for (const [menuKey, label] of Object.entries(DEFAULT_NAVIGATION_LABELS)) {
        await db.query(
            `INSERT INTO site_navigation_labels (menu_key, label)
             VALUES ($1,$2)
             ON CONFLICT (menu_key) DO NOTHING`,
            [menuKey, label]
        );
    }
})().catch(error => {
    console.error('[SITE SETTINGS] PostgreSQL initialization failed:', error.message);
});

async function getSettings() {
    await ready;
    const result = await db.query(`
        SELECT site_name, site_tagline, logo_path, country_iso, show_country_flag, favicon_path, powered_by_name, responsible_play_text, footer_legal_text,
            responsible_play_age, copyright_year, web_app_version, show_web_app_version, home_ticker_duration_seconds,
            home_show_leaderboard_ticker, home_show_leaderboard_prize_pool, home_show_leaderboard_stats,
            support_telegram, support_whatsapp, support_linkedin, support_email
        FROM site_brand_settings WHERE id = 1
    `);
    const row = result.rows[0];
    if (!row) return { ...DEFAULTS };
    return {
        siteName: String(row.site_name || '').trim().replace(/\s+/g, ' '),
        siteTagline: row.site_tagline,
        logoPath: storage.normalizePublicUrl(row.logo_path),
        countryIso: row.country_iso || DEFAULTS.countryIso,
        showCountryFlag: row.show_country_flag === true,
        faviconPath: storage.normalizePublicUrl(row.favicon_path),
        poweredByName: row.powered_by_name,
        responsiblePlayText: row.responsible_play_text,
        footerLegalText: row.footer_legal_text,
        responsiblePlayAge: row.responsible_play_age,
        copyrightYear: row.copyright_year,
        webAppVersion: row.web_app_version,
        showWebAppVersion: row.show_web_app_version === true,
        homeTickerDurationSeconds: row.home_ticker_duration_seconds,
        homeShowLeaderboardTicker: row.home_show_leaderboard_ticker === true,
        homeShowLeaderboardPrizePool: row.home_show_leaderboard_prize_pool === true,
        homeShowLeaderboardStats: row.home_show_leaderboard_stats === true,
        supportTelegram: row.support_telegram,
        supportWhatsApp: row.support_whatsapp,
        supportLinkedIn: row.support_linkedin,
        supportEmail: row.support_email
    };
}

async function getNavigationLabels() {
    await ready;
    const labels = { ...DEFAULT_NAVIGATION_LABELS };
    const result = await db.query('SELECT menu_key, label FROM site_navigation_labels');
    result.rows.forEach(row => {
        if (Object.prototype.hasOwnProperty.call(DEFAULT_NAVIGATION_LABELS, row.menu_key)) {
            labels[row.menu_key] = row.label;
        }
    });
    return labels;
}

function verifyToken(token) {
    return new Promise(resolve => authToken.verify(token, (claims, error) => {
        resolve(error ? null : claims);
    }));
}

async function requireRootAdmin(req, res, next) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) return res.status(401).json({ success: false, message: 'Admin sign-in required.' });

    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Invalid admin session.' });
    }

    const claims = await verifyToken(token);
    if (!claims || claims.scope !== 'root-admin' || !ADMIN_ROLES.has(claims.role)) {
        return res.status(403).json({ success: false, message: 'You do not have permission to change site branding.' });
    }
    next();
}

function parseLogoDataUrl(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_LOGO_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a PNG, JPG, or WebP logo smaller than 2 MB.');
    }
    const match = value.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) throw new Error('Logo must be a PNG, JPG, or WebP image.');

    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > MAX_LOGO_BYTES) {
        throw new Error('Choose a logo smaller than 2 MB.');
    }

    const mime = match[1].toLowerCase();
    const isPng = mime === 'image/png' &&
        data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg = mime === 'image/jpeg' &&
        data[0] === 0xff && data[1] === 0xd8 && data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
    const isWebp = mime === 'image/webp' &&
        data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP';
    if (!isPng && !isJpeg && !isWebp) {
        throw new Error('The uploaded image does not match its PNG, JPG, or WebP file type.');
    }

    const extension = mime === 'image/jpeg' ? 'jpg' : mime.slice('image/'.length);
    return { data, extension, contentType: mime };
}

function parseFaviconDataUrl(value) {
    if (typeof value !== 'string' || value.length > Math.ceil(MAX_LOGO_BYTES * 4 / 3) + 128) {
        throw new Error('Choose a PNG or ICO favicon smaller than 2 MB.');
    }
    const match = value.match(/^data:(image\/png|image\/(?:x-icon|vnd\.microsoft\.icon));base64,([A-Za-z0-9+/]+={0,2})$/i);
    if (!match) throw new Error('Favicon must be a PNG or ICO image.');

    const data = Buffer.from(match[2], 'base64');
    if (!data.length || data.length > MAX_LOGO_BYTES) {
        throw new Error('Choose a favicon smaller than 2 MB.');
    }

    const mime = match[1].toLowerCase();
    const isPng = mime === 'image/png' &&
        data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    let isIco = (mime === 'image/x-icon' || mime === 'image/vnd.microsoft.icon') &&
        data.length >= 6 &&
        data[0] === 0 && data[1] === 0 && data[2] === 1 && data[3] === 0 &&
        data[4] + data[5] * 256 > 0;
    if (isIco) {
        const imageCount = data[4] + data[5] * 256;
        const directoryEnd = 6 + imageCount * 16;
        isIco = data.length >= directoryEnd;
        for (let index = 0; isIco && index < imageCount; index += 1) {
            const entryOffset = 6 + index * 16;
            const imageSize = data.readUInt32LE(entryOffset + 8);
            const imageOffset = data.readUInt32LE(entryOffset + 12);
            if (!imageSize || imageOffset < directoryEnd || imageOffset + imageSize > data.length) {
                isIco = false;
            }
        }
    }
    if (!isPng && !isIco) {
        throw new Error('The uploaded image does not match its PNG or ICO file type.');
    }

    return { data, extension: isIco ? 'ico' : 'png', contentType: mime };
}

async function saveImage(image, prefix) {
    const hash = crypto.createHash('sha256').update(image.data).digest('hex');
    const filename = `${prefix}-${hash}.${image.extension}`;
    return storage.uploadBuffer(image.data, {
        filename,
        contentType: image.contentType,
        folder: 'site-branding',
        localDirectory: path.resolve(__dirname, '../media/uploads'),
        localUrlPrefix: '/media/uploads'
    });
}

router.get('/navigation-labels', async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        const data = await cache.getOrLoad('site-settings:navigation-labels', 60, getNavigationLabels);
        if (res.headersSent) return;
        return res.json({ success: true, data });
    } catch (error) {
        console.error('[SITE SETTINGS] Could not load navigation labels:', error.message);
        if (res.headersSent) return;
        return res.status(500).json({ success: false, message: 'Could not load navigation labels.' });
    }
});

router.put('/navigation-labels', requireRootAdmin, async (req, res) => {
    const labels = req.body && req.body.labels;
    if (!labels || typeof labels !== 'object' || Array.isArray(labels)) {
        return res.status(400).json({ success: false, message: 'Navigation labels are required.' });
    }
    const entries = Object.entries(labels);
    if (!entries.length || entries.some(([key, value]) =>
        !Object.prototype.hasOwnProperty.call(DEFAULT_NAVIGATION_LABELS, key) ||
        typeof value !== 'string' || !value.trim() || value.trim().length > 60 ||
        /[\u0000-\u001f]/.test(value)
    )) {
        return res.status(400).json({
            success: false,
            message: 'Use supported menu names with 1–60 printable characters each.'
        });
    }
    try {
        const client = await db.connect();
        try {
            await client.query('BEGIN');
            for (const [key, value] of entries) {
                await client.query(
                    `INSERT INTO site_navigation_labels (menu_key, label, updated_at)
                     VALUES ($1,$2,CURRENT_TIMESTAMP)
                     ON CONFLICT (menu_key) DO UPDATE SET
                        label = EXCLUDED.label,
                        updated_at = CURRENT_TIMESTAMP`,
                    [key, value.trim()]
                );
            }
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
        await cache.invalidate('site-settings:navigation-labels');
        return res.json({ success: true, data: await getNavigationLabels() });
    } catch (error) {
        console.error('[SITE SETTINGS] Could not save navigation labels:', error.message);
        return res.status(500).json({ success: false, message: 'Could not save navigation labels.' });
    }
});

router.get('/', async (req, res) => {
    try {
        res.set('Cache-Control', 'no-store');
        const data = await cache.getOrLoad('site-settings:public', 60, getSettings);
        if (res.headersSent) return;
        return res.json({ success: true, data });
    } catch (error) {
        console.error('[SITE SETTINGS] Could not load site branding:', error.message);
        if (res.headersSent) return;
        return res.status(500).json({ success: false, message: 'Could not load site settings.' });
    }
});

router.put('/', requireRootAdmin, async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return res.status(400).json({ success: false, message: 'Site settings are required.' });
    }

    const current = await getSettings();
    const siteName = typeof body.siteName === 'string'
        ? body.siteName.trim().replace(/\s+/g, ' ')
        : current.siteName;
    const siteTagline = typeof body.siteTagline === 'string' ? body.siteTagline.trim() : current.siteTagline;
    const countryIso = typeof body.countryIso === 'string' ? body.countryIso.trim().toUpperCase() : current.countryIso;
    const showCountryFlag = body.showCountryFlag == null ? current.showCountryFlag : body.showCountryFlag;
    const faviconPath = current.faviconPath;
    const poweredByName = typeof body.poweredByName === 'string'
        ? body.poweredByName.trim().replace(/\s+/g, ' ')
        : current.poweredByName;
    const responsiblePlayText = typeof body.responsiblePlayText === 'string'
        ? body.responsiblePlayText.trim()
        : current.responsiblePlayText;
    const footerLegalText = typeof body.footerLegalText === 'string'
        ? body.footerLegalText.trim()
        : current.footerLegalText;
    const responsiblePlayAge = body.responsiblePlayAge == null
        ? current.responsiblePlayAge
        : Number(body.responsiblePlayAge);
    const copyrightYear = body.copyrightYear == null
        ? current.copyrightYear
        : Number(body.copyrightYear);
    const webAppVersion = typeof body.webAppVersion === 'string'
        ? body.webAppVersion.trim()
        : current.webAppVersion;
    const showWebAppVersion = body.showWebAppVersion == null
        ? current.showWebAppVersion
        : body.showWebAppVersion;
    const homeTickerDurationSeconds = body.homeTickerDurationSeconds == null
        ? current.homeTickerDurationSeconds
        : Number(body.homeTickerDurationSeconds);
    const homeShowLeaderboardTicker = body.homeShowLeaderboardTicker == null
        ? current.homeShowLeaderboardTicker
        : body.homeShowLeaderboardTicker;
    const homeShowLeaderboardPrizePool = body.homeShowLeaderboardPrizePool == null
        ? current.homeShowLeaderboardPrizePool
        : body.homeShowLeaderboardPrizePool;
    const homeShowLeaderboardStats = body.homeShowLeaderboardStats == null
        ? current.homeShowLeaderboardStats
        : body.homeShowLeaderboardStats;
    const supportTelegram = typeof body.supportTelegram === 'string'
        ? body.supportTelegram.trim()
        : current.supportTelegram;
    const supportWhatsApp = typeof body.supportWhatsApp === 'string'
        ? body.supportWhatsApp.trim()
        : current.supportWhatsApp;
    const supportLinkedIn = typeof body.supportLinkedIn === 'string'
        ? body.supportLinkedIn.trim()
        : current.supportLinkedIn;
    const supportEmail = typeof body.supportEmail === 'string'
        ? body.supportEmail.trim()
        : current.supportEmail;
    if (!siteName || siteName.length > 80 || /[\u0000-\u001f]/.test(siteName)) {
        return res.status(400).json({ success: false, message: 'Website name must be 1–80 printable characters.' });
    }
    if (RETIRED_SITE_NAMES.has(siteName.toLowerCase())) {
        return res.status(400).json({ success: false, message: 'That website name is retired. Choose a new global website name.' });
    }
    if (siteTagline.length > 120 || /[\u0000-\u001f]/.test(siteTagline)) {
        return res.status(400).json({ success: false, message: 'Website tagline must be 120 printable characters or less.' });
    }
    if (!/^[A-Z]{2}$/.test(countryIso)) {
        return res.status(400).json({ success: false, message: 'Choose a country for the website flag.' });
    }
    if (typeof showCountryFlag !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Country flag visibility must be on or off.' });
    }
    if (poweredByName.length > 80 || /[\u0000-\u001f]/.test(poweredByName)) {
        return res.status(400).json({ success: false, message: 'Powered by name must be 80 printable characters or less.' });
    }
    if (responsiblePlayText.length > 400) {
        return res.status(400).json({ success: false, message: 'Responsible-play text must be 400 characters or less.' });
    }
    if (footerLegalText.length > 800) {
        return res.status(400).json({ success: false, message: 'Footer license/legal text must be 800 characters or less.' });
    }
    if (!Number.isInteger(responsiblePlayAge) || responsiblePlayAge < 18 || responsiblePlayAge > 99) {
        return res.status(400).json({ success: false, message: 'The age badge must be a whole number from 18 to 99.' });
    }
    if (!Number.isInteger(copyrightYear) || copyrightYear < 1900 || copyrightYear > 9999) {
        return res.status(400).json({ success: false, message: 'Copyright year must be a whole number from 1900 to 9999.' });
    }
    if (!/^\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,32})?$/.test(webAppVersion)) {
        return res.status(400).json({ success: false, message: 'Web app version must use a version number such as 1.0.0.' });
    }
    if (typeof showWebAppVersion !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Web app version visibility must be on or off.' });
    }
    if (!Number.isInteger(homeTickerDurationSeconds) || homeTickerDurationSeconds < 8 || homeTickerDurationSeconds > 90) {
        return res.status(400).json({ success: false, message: 'Ticker duration must be from 8 to 90 seconds per loop.' });
    }
    if (typeof homeShowLeaderboardTicker !== 'boolean' ||
        typeof homeShowLeaderboardPrizePool !== 'boolean' || typeof homeShowLeaderboardStats !== 'boolean') {
        return res.status(400).json({ success: false, message: 'Homepage leaderboard visibility settings must be on or off.' });
    }
    const supportLinks = [
        ['Telegram', supportTelegram],
        ['WhatsApp', supportWhatsApp],
        ['LinkedIn', supportLinkedIn]
    ];
    for (const [label, value] of supportLinks) {
        if (value.length > 300) {
            return res.status(400).json({ success: false, message: `${label} support link must be 300 characters or less.` });
        }
        if (value) {
            try {
                const url = new URL(value);
                if (!['http:', 'https:'].includes(url.protocol) || !url.hostname || url.username || url.password) {
                    throw new Error('Invalid URL');
                }
            } catch (error) {
                return res.status(400).json({ success: false, message: `${label} support link must be a valid HTTP or HTTPS URL.` });
            }
        }
    }
    if (supportEmail.length > 254 || (supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(supportEmail))) {
        return res.status(400).json({ success: false, message: 'Support email must be a valid email address of 254 characters or less.' });
    }
    if (body.resetLogo === true && body.logoDataUrl) {
        return res.status(400).json({ success: false, message: 'Choose a new logo or reset the logo, not both.' });
    }
    if (body.resetFavicon === true && body.faviconDataUrl) {
        return res.status(400).json({ success: false, message: 'Choose a new favicon or reset the favicon, not both.' });
    }

    let logo;
    if (body.logoDataUrl != null && body.logoDataUrl !== '') {
        try {
            logo = parseLogoDataUrl(body.logoDataUrl);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }
    }
    let favicon;
    if (body.faviconDataUrl != null && body.faviconDataUrl !== '') {
        try {
            favicon = parseFaviconDataUrl(body.faviconDataUrl);
        } catch (error) {
            return res.status(400).json({ success: false, message: error.message });
        }
    }

    try {
        const logoPath = body.resetLogo === true
            ? DEFAULTS.logoPath
            : logo ? await saveImage(logo, 'site-logo') : current.logoPath;
        const nextFaviconPath = body.resetFavicon === true
            ? DEFAULTS.faviconPath
            : favicon ? await saveImage(favicon, 'site-favicon') : faviconPath;
        await db.query(
            `UPDATE site_brand_settings
             SET site_name=$1, site_tagline=$2, logo_path=$3, favicon_path=$4, powered_by_name=$5,
                 responsible_play_text=$6, footer_legal_text=$7, responsible_play_age=$8,
                 copyright_year=$9, home_ticker_duration_seconds=$10,
                 home_show_leaderboard_ticker=$11, home_show_leaderboard_prize_pool=$12,
                 home_show_leaderboard_stats=$13, web_app_version=$14,
                 show_web_app_version=$15, support_telegram=$16, support_whatsapp=$17,
                 support_linkedin=$18, support_email=$19, country_iso=$20, show_country_flag=$21,
                 updated_at=CURRENT_TIMESTAMP
             WHERE id=1`,
            [
                siteName, siteTagline, logoPath, nextFaviconPath, poweredByName, responsiblePlayText,
                footerLegalText, responsiblePlayAge, copyrightYear, homeTickerDurationSeconds,
                homeShowLeaderboardTicker, homeShowLeaderboardPrizePool, homeShowLeaderboardStats,
                webAppVersion, showWebAppVersion, supportTelegram, supportWhatsApp, supportLinkedIn, supportEmail,
                countryIso, showCountryFlag
            ]
        );
        await cache.invalidate('site-settings:public');
        return res.json({ success: true, data: await getSettings() });
    } catch (error) {
        console.error('[SITE SETTINGS] Could not save site branding:', error.message);
        return res.status(500).json({ success: false, message: 'Could not save site settings.' });
    }
});

module.exports = router;
