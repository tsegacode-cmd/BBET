const express = require('express');
const crypto = require('crypto');
const authToken = require('./auth-token');
const { db } = require('../database/db');
const { CORE_ODDS_API_MARKETS } = require('./sport-own-odds');

const router = express.Router();
const ADMIN_ROLES = new Set(['superroot', 'admin']);
const PRODUCTS = new Set(['sportBet', 'virtualCasino']);
const ODDS_REGIONS = new Set(['eu', 'uk', 'us', 'us2', 'au']);
const ODDS_API_BASE = 'https://api.the-odds-api.com/v4';
const ODDS_CACHE_MS = 10000;
const ODDS_REQUEST_TIMEOUT_MS = 8000;
const eventOddsCache = new Map();
const eventOddsInFlight = new Map();
const DEFAULT_PROFILES = {
    sportBet: { providerName: '', baseUrl: '', mode: 'sandbox', configured: false },
    virtualCasino: { providerName: '', baseUrl: '', mode: 'sandbox', configured: false }
};
const DEFAULT_ODDS_CONFIG = { sportKeys: ['upcoming'], region: 'eu', autoSettleEnabled: false };
const oddsCache = new Map();
const oddsInFlight = new Map();
let autoSettlementStatus = {
    lastCheckedAt: null,
    lastError: '',
    settledMatches: 0,
    skippedMatches: 0
};

router.use(express.json({ limit: '16kb' }));

let settingsSchemaReady;
function ensureSettingsSchema() {
    if (!settingsSchemaReady) {
        settingsSchemaReady = (async () => {
            await db.query(`
                CREATE TABLE IF NOT EXISTS betting_api_profiles (
                    product TEXT PRIMARY KEY,
                    profile_json TEXT NOT NULL,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await db.query(`
                CREATE TABLE IF NOT EXISTS betting_odds_feed_settings (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    sport_keys_json TEXT NOT NULL DEFAULT '["upcoming"]',
                    region TEXT NOT NULL DEFAULT 'eu',
                    auto_settle_enabled INTEGER NOT NULL DEFAULT 0,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `);
            await db.query(
                'ALTER TABLE betting_odds_feed_settings ADD COLUMN IF NOT EXISTS auto_settle_enabled INTEGER NOT NULL DEFAULT 0'
            );
            await db.query(
                'INSERT INTO betting_odds_feed_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING'
            );
            await db.query(`
                CREATE TABLE IF NOT EXISTS betting_odds_api_secret (
                    id INTEGER PRIMARY KEY CHECK (id = 1),
                    encrypted_key TEXT NOT NULL,
                    iv TEXT NOT NULL,
                    auth_tag TEXT NOT NULL,
                    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
                )
            `);
        })().catch(error => {
            settingsSchemaReady = null;
            throw error;
        });
    }
    return settingsSchemaReady;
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
        return res.status(403).json({ success: false, message: 'Only a superroot or admin can change betting API settings.' });
    }
    next();
}

async function getProfiles() {
    await ensureSettingsSchema();
    const profiles = { ...DEFAULT_PROFILES };
    const result = await db.query('SELECT product, profile_json FROM betting_api_profiles');
    (result.rows || []).forEach(row => {
        if (!PRODUCTS.has(row.product)) return;
        const parsed = JSON.parse(row.profile_json);
        profiles[row.product] = {
            ...DEFAULT_PROFILES[row.product],
            providerName: parsed.providerName,
            baseUrl: parsed.baseUrl,
            mode: 'sandbox',
            configured: Boolean(parsed.providerName && parsed.baseUrl)
        };
    });
    return profiles;
}

async function getFixtureProviderProfile() {
    const profiles = await getProfiles();
    return profiles.sportBet || null;
}

function validateProfile(body) {
    const providerName = String(body.providerName || '').trim();
    const rawBaseUrl = String(body.baseUrl || '').trim();
    if (providerName.length > 120) throw new Error('Provider name must be 120 characters or fewer.');
    if (rawBaseUrl.length > 500) throw new Error('Provider base URL must be 500 characters or fewer.');
    if (Boolean(providerName) !== Boolean(rawBaseUrl)) {
        throw new Error('Enter both a provider name and a base URL, or leave both blank.');
    }
    if (!rawBaseUrl) return { providerName: '', baseUrl: '' };

    let parsed;
    try {
        parsed = new URL(rawBaseUrl);
    } catch (error) {
        throw new Error('Enter a valid provider base URL.');
    }
    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback)) {
        throw new Error('Use HTTPS for provider URLs. HTTP is allowed only for localhost sandbox testing.');
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
        throw new Error('Do not put credentials, query parameters, or fragments in the provider base URL.');
    }

    return {
        providerName,
        baseUrl: `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`
    };
}

async function getOddsConfig() {
    await ensureSettingsSchema();
    const result = await db.query(
        'SELECT sport_keys_json, region, auto_settle_enabled FROM betting_odds_feed_settings WHERE id = 1'
    );
    const row = result.rows[0] || null;
    let sportKeys = DEFAULT_ODDS_CONFIG.sportKeys;
    const storedSportKeys = row && row.sport_keys_json;
    if (typeof storedSportKeys === 'string' &&
        storedSportKeys.trim() &&
        storedSportKeys.trim().toLowerCase() !== 'undefined') {
        try {
            const parsed = JSON.parse(storedSportKeys);
            if (Array.isArray(parsed)) sportKeys = parsed;
        } catch (error) {
            console.error('Stored Odds API sport keys are invalid:', error.message);
        }
    }
    return {
        sportKeys,
        region: row && ODDS_REGIONS.has(row.region) ? row.region : DEFAULT_ODDS_CONFIG.region,
        autoSettleEnabled: Number(row && row.auto_settle_enabled) === 1
    };
}

async function getOddsApiKey() {
    const environmentKey = String(process.env.THE_ODDS_API_KEY || '').trim();
    if (environmentKey) return environmentKey;

    await ensureSettingsSchema();
    const result = await db.query('SELECT encrypted_key, iv, auth_tag FROM betting_odds_api_secret WHERE id = 1');
    const row = result.rows[0];
    if (!row) return '';

    try {
        const decipher = crypto.createDecipheriv(
            'aes-256-gcm',
            await getOddsEncryptionKey(),
            Buffer.from(row.iv, 'hex')
        );
        decipher.setAuthTag(Buffer.from(row.auth_tag, 'hex'));
        return Buffer.concat([
            decipher.update(Buffer.from(row.encrypted_key, 'hex')),
            decipher.final()
        ]).toString('utf8');
    } catch (error) {
        console.error('Could not decrypt the saved Odds API key:', error.message);
        return '';
    }
}

async function getOddsEncryptionKey() {
    let secret = process.env.FUND_TOKEN_SECRET;
    if (!secret) {
        const result = await db.query("SELECT value FROM fund_secrets WHERE name = 'token_secret'");
        secret = result.rows[0] && result.rows[0].value;
    }
    if (!secret) throw new Error('The server encryption secret is unavailable.');
    return crypto.createHash('sha256')
        .update('betting-odds-api-key:v1\0')
        .update(String(secret))
        .digest();
}

async function getOddsApiKeySource() {
    if (String(process.env.THE_ODDS_API_KEY || '').trim()) return 'environment';
    await ensureSettingsSchema();
    const result = await db.query('SELECT 1 FROM betting_odds_api_secret WHERE id = 1');
    return result.rows.length
        ? 'dashboard'
        : 'missing';
}

async function encryptOddsApiKey(apiKey) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', await getOddsEncryptionKey(), iv);
    const encryptedKey = Buffer.concat([
        cipher.update(apiKey, 'utf8'),
        cipher.final()
    ]);
    return {
        encryptedKey: encryptedKey.toString('hex'),
        iv: iv.toString('hex'),
        authTag: cipher.getAuthTag().toString('hex')
    };
}

async function fetchOddsApi(pathname, query) {
    const apiKey = await getOddsApiKey();
    if (!apiKey) {
        const error = new Error('The Odds API is not configured. Set THE_ODDS_API_KEY on the server and restart it.');
        error.statusCode = 503;
        throw error;
    }

    const url = new URL(`${ODDS_API_BASE}${pathname}`);
    Object.entries(query || {}).forEach(([key, value]) => url.searchParams.set(key, value));
    const response = await fetch(url, {
        method: 'GET',
        headers: { 'x-api-key': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(ODDS_REQUEST_TIMEOUT_MS)
    });
    if (!response.ok) {
        const error = new Error(response.status === 401 || response.status === 403
            ? 'The Odds API rejected the server key. Check THE_ODDS_API_KEY.'
            : response.status === 429
                ? 'The Odds API quota or rate limit was reached. Wait before retrying.'
                : `The Odds API returned HTTP ${response.status}.`);
        error.statusCode = response.status === 401 || response.status === 403 ? 502 : 503;
        throw error;
    }
    const data = await response.json();
    return {
        data,
        quota: {
            remaining: response.headers.get('x-requests-remaining'),
            used: response.headers.get('x-requests-used'),
            last: response.headers.get('x-requests-last')
        }
    };
}

async function fetchConfiguredScores() {
    const config = await getOddsConfig();
    if (!config.autoSettleEnabled) {
        return { enabled: false, sportKeys: [], events: [], errors: [], quota: [] };
    }

    const sportKeys = config.sportKeys.filter(key => key !== 'upcoming');
    if (!sportKeys.length) {
        throw new Error('Select one or more specific provider sport keys before enabling automatic settlement.');
    }

    const results = await Promise.all(sportKeys.map(async sportKey => {
        try {
            const result = await fetchOddsApi(`/sports/${encodeURIComponent(sportKey)}/scores`, {
                daysFrom: '3',
                dateFormat: 'iso'
            });
            if (!Array.isArray(result.data)) {
                throw new Error('The provider returned an invalid score list.');
            }
            return { sportKey, events: result.data, quota: result.quota, error: '' };
        } catch (error) {
            return {
                sportKey,
                events: [],
                quota: null,
                error: `${sportKey}: ${error.message}`
            };
        }
    }));

    return {
        enabled: true,
        sportKeys,
        events: results.flatMap(result => result.events),
        errors: results.filter(result => result.error).map(result => result.error),
        quota: results.filter(result => result.quota).map(result => ({ sportKey: result.sportKey, ...result.quota }))
    };
}

function normalizeOddsEvents(events, sportKey) {
    return events.flatMap(event => {
        const prices = { home: 0, draw: 0, away: 0 };
        (event.bookmakers || []).forEach(bookmaker => {
            (bookmaker.markets || []).forEach(market => {
                if (market.key !== 'h2h') return;
                (market.outcomes || []).forEach(outcome => {
                    const price = Number(outcome.price);
                    if (!Number.isFinite(price) || price <= 1) return;
                    if (outcome.name === event.home_team) prices.home = Math.max(prices.home, price);
                    else if (outcome.name === event.away_team) prices.away = Math.max(prices.away, price);
                    else if (String(outcome.name).toLowerCase() === 'draw') prices.draw = Math.max(prices.draw, price);
                });
            });
        });
        if (!prices.home || !prices.away) return [];
        return [{
            id: event.id,
            provider: 'The Odds API',
            sport: event.sport_key || sportKey,
            league: event.sport_title || event.sport_key || sportKey,
            time: event.commence_time,
            home: event.home_team,
            away: event.away_team,
            odds: {
                home: prices.home,
                draw: prices.draw || null,
                away: prices.away
            },
            bookmakerCount: (event.bookmakers || []).filter(bookmaker =>
                (bookmaker.markets || []).some(market => market.key === 'h2h')
            ).length
        }];
    });
}

async function fetchConfiguredOddsEvents() {
    const config = await getOddsConfig();
    if (!await getOddsApiKey()) {
        return {
            configured: false,
            provider: 'The Odds API',
            region: config.region,
            sportKeys: config.sportKeys,
            events: [],
            errors: ['The Odds API key is not configured.'],
            quota: []
        };
    }

    const cacheKey = `${config.region}:${config.sportKeys.join(',')}`;
    const cached = oddsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.data, cached: true };
    }

    let pending = oddsInFlight.get(cacheKey);
    if (!pending) {
        pending = Promise.all(config.sportKeys.map(async sportKey => {
            try {
                const result = await fetchOddsApi(`/sports/${encodeURIComponent(sportKey)}/odds`, {
                    regions: config.region,
                    markets: 'h2h',
                    oddsFormat: 'decimal',
                    dateFormat: 'iso'
                });
                if (!Array.isArray(result.data)) throw new Error('The provider returned an invalid event list.');
                return {
                    sportKey,
                    events: normalizeOddsEvents(result.data, sportKey),
                    quota: result.quota,
                    error: ''
                };
            } catch (error) {
                return { sportKey, events: [], quota: null, error: `${sportKey}: ${error.message}` };
            }
        })).then(results => {
            const data = {
                configured: true,
                provider: 'The Odds API',
                region: config.region,
                sportKeys: config.sportKeys,
                events: results.flatMap(result => result.events),
                errors: results.filter(result => result.error).map(result => result.error),
                quota: results.filter(result => result.quota)
                    .map(result => ({ sportKey: result.sportKey, ...result.quota }))
            };
            oddsCache.set(cacheKey, { data, expiresAt: Date.now() + ODDS_CACHE_MS });
            return data;
        });
        oddsInFlight.set(cacheKey, pending);
    }

    try {
        return await pending;
    } finally {
        if (oddsInFlight.get(cacheKey) === pending) oddsInFlight.delete(cacheKey);
    }
}

async function fetchConfiguredEventOdds(sportKey, eventId, markets = CORE_ODDS_API_MARKETS) {
    const config = await getOddsConfig();
    const normalizedSportKey = String(sportKey || '').trim();
    const normalizedEventId = String(eventId || '').trim();
    const requestedMarkets = Array.from(new Set((Array.isArray(markets) ? markets : [])
        .map(value => String(value).trim())
        .filter(value => CORE_ODDS_API_MARKETS.includes(value))));

    if (!normalizedSportKey || !/^[a-z0-9_]+$/i.test(normalizedSportKey) ||
        !normalizedEventId || normalizedEventId.length > 200 ||
        !requestedMarkets.length) {
        const error = new Error('A valid provider event and supported markets are required.');
        error.statusCode = 400;
        throw error;
    }
    if (!config.sportKeys.includes('upcoming') && !config.sportKeys.includes(normalizedSportKey)) {
        const error = new Error('This provider sport is not included in the configured Odds API feed.');
        error.statusCode = 400;
        throw error;
    }

    const cacheKey = `${config.region}:${normalizedSportKey}:${normalizedEventId}:${requestedMarkets.join(',')}`;
    const cached = eventOddsCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return { ...cached.data, cached: true };

    let pending = eventOddsInFlight.get(cacheKey);
    if (!pending) {
        pending = (async () => {
            const result = await fetchOddsApi(
                `/sports/${encodeURIComponent(normalizedSportKey)}/events/${encodeURIComponent(normalizedEventId)}/odds`,
                {
                    regions: config.region,
                    markets: requestedMarkets.join(','),
                    oddsFormat: 'decimal',
                    dateFormat: 'iso'
                }
            );
            const event = Array.isArray(result.data) ? result.data[0] : result.data;
            if (!event || String(event.id || '') !== normalizedEventId ||
                !Array.isArray(event.bookmakers)) {
                const error = new Error('The Odds API returned invalid market data for this fixture.');
                error.statusCode = 502;
                throw error;
            }
            const data = {
                configured: true,
                provider: 'The Odds API',
                region: config.region,
                requestedMarkets,
                event,
                quota: result.quota
            };
            eventOddsCache.set(cacheKey, { data, expiresAt: Date.now() + ODDS_CACHE_MS });
            return data;
        })();
        eventOddsInFlight.set(cacheKey, pending);
    }

    try {
        return await pending;
    } finally {
        if (eventOddsInFlight.get(cacheKey) === pending) eventOddsInFlight.delete(cacheKey);
    }
}

router.get('/odds/sports', requireRootAdmin, async (req, res) => {
    try {
        const result = await fetchOddsApi('/sports', {});
        if (!Array.isArray(result.data)) throw new Error('The Odds API returned an invalid sports list.');
        res.json({
            success: true,
            sports: result.data.map(sport => ({
                key: sport.key,
                group: sport.group,
                title: sport.title,
                active: sport.active,
                hasOutrights: sport.has_outrights
            })),
            quota: result.quota
        });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Could not load The Odds API sports:', error);
        res.status(502).json({ success: false, message: 'Could not reach The Odds API sports list.' });
    }
});

router.put('/odds/key', requireRootAdmin, async (req, res) => {
    if (String(process.env.THE_ODDS_API_KEY || '').trim()) {
        return res.status(409).json({
            success: false,
            message: 'A server environment key is active and takes priority over a dashboard key.'
        });
    }

    const apiKey = typeof (req.body || {}).apiKey === 'string' ? req.body.apiKey.trim() : '';
    if (!apiKey || apiKey.length > 512 || /[\u0000-\u001f\u007f]/.test(apiKey)) {
        return res.status(400).json({ success: false, message: 'Enter a valid The Odds API key.' });
    }

    try {
        await ensureSettingsSchema();
        const encrypted = await encryptOddsApiKey(apiKey);
        await db.query(`
            INSERT INTO betting_odds_api_secret (id, encrypted_key, iv, auth_tag, updated_at)
            VALUES (1, $1, $2, $3, CURRENT_TIMESTAMP)
            ON CONFLICT (id) DO UPDATE SET
                encrypted_key = EXCLUDED.encrypted_key,
                iv = EXCLUDED.iv,
                auth_tag = EXCLUDED.auth_tag,
                updated_at = CURRENT_TIMESTAMP
        `, [encrypted.encryptedKey, encrypted.iv, encrypted.authTag]);
        oddsCache.clear();
        eventOddsCache.clear();
        res.json({
            success: true,
            keyConfigured: true,
            keySource: 'dashboard',
            message: 'The Odds API key was saved encrypted on the server.'
        });
    } catch (error) {
        console.error('Could not save The Odds API key:', error);
        res.status(500).json({ success: false, message: 'Could not save The Odds API key.' });
    }
});

router.delete('/odds/key', requireRootAdmin, async (req, res) => {
    try {
        if ((await getOddsConfig()).autoSettleEnabled) {
            return res.status(409).json({
                success: false,
                message: 'Disable automatic result settlement before removing the configured key.'
            });
        }
        await ensureSettingsSchema();
        await db.query('DELETE FROM betting_odds_api_secret WHERE id = 1');
        oddsCache.clear();
        eventOddsCache.clear();
        const keyConfigured = Boolean(String(process.env.THE_ODDS_API_KEY || '').trim());
        res.json({
            success: true,
            keyConfigured,
            keySource: keyConfigured ? 'environment' : 'missing',
            message: keyConfigured
                ? 'The saved dashboard key was removed. The server environment key remains active.'
                : 'The saved Odds API key was removed.'
        });
    } catch (error) {
        console.error('Could not remove The Odds API key:', error);
        res.status(500).json({ success: false, message: 'Could not remove The Odds API key.' });
    }
});

router.get('/odds/config', requireRootAdmin, async (req, res) => {
    try {
        res.json({
            success: true,
            config: await getOddsConfig(),
            keyConfigured: Boolean(await getOddsApiKey()),
            keySource: await getOddsApiKeySource()
        });
    } catch (error) {
        console.error('Could not load Odds API feed settings:', error);
        res.status(500).json({ success: false, message: 'Could not load Odds API feed settings.' });
    }
});

router.put('/odds/config', requireRootAdmin, async (req, res) => {
    const body = req.body || {};
    const sportKeys = Array.isArray(body.sportKeys)
        ? Array.from(new Set(body.sportKeys.map(value => String(value).trim()).filter(Boolean)))
        : [];
    const region = String(body.region || '').trim().toLowerCase();
    if (!sportKeys.length || sportKeys.length > 5 ||
        sportKeys.some(key => key.length > 80 || !/^[a-z0-9_]+$/.test(key))) {
        return res.status(400).json({ success: false, message: 'Choose 1 to 5 valid Odds API sport keys.' });
    }
    if (!ODDS_REGIONS.has(region)) {
        return res.status(400).json({ success: false, message: 'Choose a supported Odds API region.' });
    }
    try {
        const autoSettleEnabled = body.autoSettleEnabled === undefined
            ? (await getOddsConfig()).autoSettleEnabled
            : body.autoSettleEnabled === true;
        if (autoSettleEnabled && !await getOddsApiKey()) {
            return res.status(400).json({ success: false, message: 'Configure an API key for The Odds API before enabling automatic settlement.' });
        }
        if (autoSettleEnabled && sportKeys.every(key => key === 'upcoming')) {
            return res.status(400).json({ success: false, message: 'Select at least one specific provider sport key for automatic settlement; “upcoming” cannot be used for score results.' });
        }
        await ensureSettingsSchema();
        await db.query(`UPDATE betting_odds_feed_settings
                        SET sport_keys_json = $1, region = $2, auto_settle_enabled = $3,
                            updated_at = CURRENT_TIMESTAMP
                        WHERE id = 1`,
            [JSON.stringify(sportKeys), region, autoSettleEnabled ? 1 : 0]);
        oddsCache.clear();
        eventOddsCache.clear();
        res.json({
            success: true,
            config: { sportKeys, region, autoSettleEnabled },
            keyConfigured: Boolean(await getOddsApiKey()),
            keySource: await getOddsApiKeySource(),
            message: 'The Odds API feed settings were saved.'
        });
        if (typeof router.runAutoSettlement === 'function') {
            setImmediate(() => router.runAutoSettlement());
        }
    } catch (error) {
        console.error('Could not save Odds API feed settings:', error);
        res.status(500).json({ success: false, message: 'Could not save Odds API feed settings.' });
    }
});

router.get('/odds/settlement/status', requireRootAdmin, async (req, res) => {
    try {
        const config = await getOddsConfig();
        res.json({
            success: true,
            enabled: config.autoSettleEnabled,
            keyConfigured: Boolean(await getOddsApiKey()),
            sportKeys: config.sportKeys,
            status: autoSettlementStatus
        });
    } catch (error) {
        console.error('Could not load automatic settlement status:', error);
        res.status(500).json({ success: false, message: 'Could not load automatic settlement status.' });
    }
});

router.get('/odds/events', async (req, res) => {
    try {
        const feed = await fetchConfiguredOddsEvents();
        if (!feed.configured) {
            return res.status(503).json({ success: false, message: feed.errors[0] });
        }
        res.json({ success: true, ...feed });
    } catch (error) {
        if (error.statusCode) return res.status(error.statusCode).json({ success: false, message: error.message });
        console.error('Could not load The Odds API events:', error);
        res.status(502).json({ success: false, message: 'Could not reach The Odds API events feed.' });
    }
});

router.get('/', requireRootAdmin, async (req, res) => {
    try {
        res.json({
            success: true,
            profiles: await getProfiles(),
            oddsApi: { providerName: 'The Odds API', keyConfigured: Boolean(await getOddsApiKey()) },
            message: 'The Odds API supplies Sport Bet fixtures and odds, plus optional final-score settlement. Bet placement remains on the existing sportsbook.'
        });
    } catch (error) {
        console.error('Could not read betting API profiles:', error);
        res.status(500).json({ success: false, message: 'Could not load betting API settings.' });
    }
});

router.getConfiguredScores = fetchConfiguredScores;
router.getConfiguredOddsEvents = fetchConfiguredOddsEvents;
router.getConfiguredEventOdds = fetchConfiguredEventOdds;
router.getOddsFeedConfig = getOddsConfig;
router.getFixtureProviderProfile = getFixtureProviderProfile;
router.getOddsApiKey = getOddsApiKey;
router.recordAutoSettlementStatus = status => {
    autoSettlementStatus = { ...autoSettlementStatus, ...status };
};

router.put('/:product', requireRootAdmin, async (req, res) => {
    const product = req.params.product;
    if (!PRODUCTS.has(product)) {
        return res.status(404).json({ success: false, message: 'Unknown betting product.' });
    }

    try {
        const profile = validateProfile(req.body || {});
        await ensureSettingsSchema();
        await db.query(`
            INSERT INTO betting_api_profiles (product, profile_json, updated_at)
            VALUES ($1, $2, CURRENT_TIMESTAMP)
            ON CONFLICT (product) DO UPDATE SET
                profile_json = EXCLUDED.profile_json,
                updated_at = CURRENT_TIMESTAMP
        `, [product, JSON.stringify(profile)]);

        res.json({
            success: true,
            profile: { ...profile, mode: 'sandbox', configured: Boolean(profile.providerName && profile.baseUrl) },
            message: 'Sandbox profile saved. No external API requests or live betting have been enabled.'
        });
    } catch (error) {
        if (error instanceof Error && !error.code) {
            return res.status(400).json({ success: false, message: error.message });
        }
        console.error('Could not save betting API profile:', error);
        res.status(500).json({ success: false, message: 'Could not save betting API settings.' });
    }
});

router.get('/analytics', requireRootAdmin, async (req, res) => {
    const page = Math.max(1, Math.min(100000, Number.parseInt(req.query.page, 10) || 1));
    const status = String(req.query.status || '').trim().toLowerCase();
    const search = String(req.query.search || '').trim().slice(0, 100);
    const conditions = [];
    const params = [];
    const allowedStatuses = new Set(['open', 'won', 'lost', 'cashed_out', 'void']);
    if (status && status !== 'all') {
        if (!allowedStatuses.has(status)) {
            return res.status(400).json({ success: false, message: 'Invalid sportsbook status filter.' });
        }
        conditions.push(`LOWER(status) = $${params.length + 1}`);
        params.push(status);
    }
    if (search) {
        conditions.push(`(CAST(id AS TEXT) LIKE $${params.length + 1} OR username LIKE $${params.length + 2})`);
        params.push(`%${search}%`, `%${search}%`);
    }
    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

    try {
        await ensureSettingsSchema();
        const countResult = await db.query(`SELECT COUNT(*) AS total FROM sport_prediction_slips ${where}`, params);
        const summaryResult = await db.query(`
            SELECT
                COUNT(*) AS slips,
                COALESCE(SUM(CASE WHEN LOWER(status) NOT IN ('open', 'pending') THEN stake ELSE 0 END), 0) AS settled_stake,
                COALESCE(SUM(CASE WHEN LOWER(status) IN ('won', 'cashed_out') THEN COALESCE(payout, 0)
                                  ELSE COALESCE(cashout_paid, 0) END), 0) AS paid_out,
                COALESCE(SUM(CASE WHEN LOWER(status) NOT IN ('open', 'pending') THEN cashback ELSE 0 END), 0) AS cashback
            FROM sport_prediction_slips
            ${where}
        `, params);
        const rowsResult = await db.query(`
            SELECT id, username, stake, total_odds, potential_win, payout, cashout_paid,
                   cashback, status, created_at
            FROM sport_prediction_slips
            ${where}
            ORDER BY created_at DESC, id DESC
            LIMIT 20 OFFSET $${params.length + 1}
        `, [...params, (page - 1) * 20]);
        const count = countResult.rows[0] || { total: 0 };
        const summary = summaryResult.rows[0] || { slips: 0, settled_stake: 0, paid_out: 0, cashback: 0 };
        const paidOut = Number(summary.paid_out) || 0;
        const cashback = Number(summary.cashback) || 0;
        const settledStake = Number(summary.settled_stake) || 0;

        res.json({
            success: true,
            page,
            pageSize: 20,
            total: Number(count.total) || 0,
            summary: {
                slips: Number(summary.slips) || 0,
                settledStake,
                paidOut,
                cashback,
                netResult: settledStake - paidOut - cashback
            },
            rows: Array.isArray(rowsResult.rows) ? rowsResult.rows : []
        });
    } catch (error) {
        console.error('Could not load sportsbook analytics:', error);
        res.status(503).json({
            success: false,
            message: 'Sportsbook analytics are unavailable until the sportsbook tables are initialized.',
            rows: [],
            summary: { slips: 0, settledStake: 0, paidOut: 0, cashback: 0, netResult: 0 },
            page,
            pageSize: 20,
            total: 0
        });
    }
});

module.exports = router;
