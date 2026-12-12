const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const authToken = require('./auth-token');
const { pool } = require('../database/db');
const getSiteBrandName = require('./site-brand-name');

const router = express.Router();
const MAX_MESSAGE_LENGTH = 2000;
let warnedMissingAiKey = false;
const WEBSITE_SNAPSHOT_REFRESH_MS = 2 * 60 * 1000;
let websiteSnapshotCache = '';
let websiteSnapshotUpdatedAt = 0;

function detectMessageLanguage(message) {
    return /[\u1200-\u137F]/.test(String(message || '')) || /\b(ሰላም|አስተያየት|ጨዋታ|አማርኛ|እንዴት|ምን|ተጨማሪ|ድጋፍ|የገንዘብ|ኦቲፒ)\b/i.test(String(message || '')) ? 'am' : 'en';
}

async function getCurrentWebsiteSnapshot() {
    const now = Date.now();
    if (websiteSnapshotCache && now - websiteSnapshotUpdatedAt < WEBSITE_SNAPSHOT_REFRESH_MS) {
        return websiteSnapshotCache;
    }

    const sections = [];
    const siteName = await getSiteBrandName();
    sections.push(`${siteName || 'This website'} public status snapshot.`);

    try {
        const snapshotPath = path.join(__dirname, '..', 'game-state.json');
        if (fs.existsSync(snapshotPath)) {
            const state = JSON.parse(fs.readFileSync(snapshotPath, 'utf8'));
            if (state && typeof state === 'object') {
                const rooms = Object.values(state);
                const activeRooms = rooms.filter(room => room && room.status && String(room.status).toUpperCase() !== 'WAITING');
                const waitingRooms = rooms.filter(room => room && room.status && String(room.status).toUpperCase() === 'WAITING');
                const totalPrizePool = rooms.reduce((sum, room) => sum + (Number(room && room.prizePool) || 0), 0);
                const players = rooms.reduce((sum, room) => sum + (Number(room && room.players) || 0), 0);
                sections.push(`Live Bingo rooms: ${rooms.length} total, ${waitingRooms.length} waiting, ${activeRooms.length} active, ${players} tracked players, ${totalPrizePool} ETB tracked prize pool.`);
            }
        }
    } catch (error) {
        sections.push('Live room data was temporarily unavailable.');
    }

    try {
        const tableResult = await pool.query(`
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = 'game_control'
        `);
        if (tableResult.rows.length) {
            const columnResult = await pool.query(`
                SELECT column_name FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'game_control'
            `);
            const columnNames = new Set(columnResult.rows.map(column => column.column_name));
            if (['game_name', 'enabled', 'visible', 'health_status'].every(name => columnNames.has(name))) {
                const gamesResult = await pool.query(`
                    SELECT game_name, enabled, visible, health_status,
                           bonus_budget, timer_duration_seconds
                    FROM game_control
                    ORDER BY game_name
                `);
                const games = gamesResult.rows;
                if (games.length) {
                    const publicGames = games
                        .filter(game => Number(game.visible) === 1)
                        .map(game => {
                            const status = Number(game.enabled) === 1
                                ? String(game.health_status || 'healthy')
                                : 'disabled';
                            return `${game.game_name}: ${status}`;
                        });
                    if (publicGames.length) sections.push(`Game availability: ${publicGames.join('; ')}.`);
                }
            }
        }
    } catch (error) {
        sections.push('Game availability settings were temporarily unavailable.');
    }

    try {
        const roomTable = await pool.query(`
            SELECT 1 FROM information_schema.tables
            WHERE table_schema = 'public' AND table_name = 'bingo_rooms'
        `);
        if (roomTable.rows.length) {
            const roomResult = await pool.query(`
                SELECT room_number, stake, prize_pool, status, current_players
                FROM bingo_rooms
                ORDER BY room_number ASC
            `);
            const rooms = roomResult.rows;
            if (rooms.length) {
                const summaries = rooms.slice(0, 20).map(room =>
                    `room ${room.room_number}: ${room.status || 'unknown'}, ${room.current_players || 0} players, ${room.stake || 0} ETB stake, ${room.prize_pool || 0} ETB prize`
                );
                sections.push(`Bingo room settings: ${summaries.join('; ')}.`);
            }
        }
    } catch (error) {
        sections.push('Bingo room settings were temporarily unavailable.');
    }

    sections.push(`Snapshot refreshed at ${new Date(now).toISOString()}.`);
    websiteSnapshotCache = sections.join(' ');
    websiteSnapshotUpdatedAt = now;
    return websiteSnapshotCache;
}

async function getPlatformKnowledge() {
    const siteName = await getSiteBrandName();
    const snapshot = await getCurrentWebsiteSnapshot();
    return [
        siteName ? `${siteName} is an online gaming platform.` : 'This website is an online gaming platform.',
        'The platform offers Spin Win, Bingo, Speed Bingo, and Keshkesh games.',
        'Players can sign up and log in with a phone number.',
        'Deposit and withdrawal requests use OTP verification.',
        snapshot,
        "Do not claim to know a player's balance, transaction status, payment provider, processing time, or account details; a human support operator must check account-specific issues."
    ].filter(Boolean).join(' ');
}

const websiteSnapshotTimer = setInterval(() => {
    getCurrentWebsiteSnapshot().catch(error => {
        console.error('[LIVE CHAT] Could not refresh website snapshot:', error.message);
    });
}, WEBSITE_SNAPSHOT_REFRESH_MS);
if (typeof websiteSnapshotTimer.unref === 'function') websiteSnapshotTimer.unref();

async function ensureChatSchema() {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            CREATE TABLE IF NOT EXISTS live_chat_conversations (
                user_id BIGINT PRIMARY KEY,
                username TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved')),
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                resolved_at TIMESTAMPTZ
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS live_chat_messages (
                id BIGSERIAL PRIMARY KEY,
                user_id BIGINT NOT NULL,
                sender_type TEXT NOT NULL CHECK (sender_type IN ('user', 'admin', 'ai')),
                sender_name TEXT NOT NULL,
                message TEXT NOT NULL CHECK (length(message) BETWEEN 1 AND 2000),
                read_by_user INTEGER NOT NULL DEFAULT 0,
                read_by_admin INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
        `);
        await client.query(`
            CREATE TABLE IF NOT EXISTS live_chat_welcome_sessions (
                user_id BIGINT NOT NULL,
                session_id TEXT NOT NULL,
                created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
                PRIMARY KEY (user_id, session_id)
            )
        `);
        const constraints = await client.query(`
            SELECT conname, pg_get_constraintdef(oid) AS definition
            FROM pg_constraint
            WHERE conrelid = 'public.live_chat_messages'::regclass
              AND contype = 'c'
        `);
        const senderConstraints = constraints.rows.filter(row =>
            /sender_type/i.test(row.definition)
        );
        if (!senderConstraints.some(row => /'ai'/i.test(row.definition))) {
            for (const constraint of senderConstraints) {
                await client.query(
                    `ALTER TABLE live_chat_messages DROP CONSTRAINT "${constraint.conname.replace(/"/g, '""')}"`
                );
            }
            await client.query(`
                ALTER TABLE live_chat_messages
                ADD CONSTRAINT live_chat_messages_sender_type_check
                CHECK (sender_type IN ('user', 'admin', 'ai'))
            `);
        }
        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_live_chat_messages_user_id_id
                ON live_chat_messages(user_id, id)
        `);
        await client.query(`
            CREATE INDEX IF NOT EXISTS idx_live_chat_messages_unread_admin
                ON live_chat_messages(user_id, read_by_admin, sender_type)
        `);
        await client.query('COMMIT');
    } catch (error) {
        await rollbackChatTransaction(client, 'schema initialization');
        throw error;
    } finally {
        client.release();
    }
}

let chatSchemaReady;
router.use(async (req, res, next) => {
    try {
        chatSchemaReady = chatSchemaReady || ensureChatSchema();
        await chatSchemaReady;
        next();
    } catch (error) {
        chatSchemaReady = null;
        return handleDatabaseError(res, error, 'initialize live chat schema');
    }
});

function verifyToken(token) {
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => resolve(error ? null : claims));
    });
}

async function requirePlayer(req, res, next) {
    const authorization = req.get('authorization') || req.get('x-auth-token') || '';
    const token = authorization.replace(/^Bearer\s+/i, '').trim();
    const claims = await verifyToken(token);
    const userId = claims && Number(claims.uid);
    if (!claims || claims.scope !== 'app' || !Number.isSafeInteger(userId) || userId <= 0) {
        return res.status(401).json({ success: false, message: 'Sign in to chat with support.' });
    }
    req.chatPlayer = {
        userId,
        username: String(claims.uname || `Player ${userId}`).slice(0, 80),
        sessionId: String(claims.sid || crypto.createHash('sha256').update(token).digest('hex')).slice(0, 128)
    };
    next();
}

async function hasLiveChatDashboardAccess(claims) {
    if (String(claims.role || '').toLowerCase() === 'superroot') return true;

    const permissionTables = await pool.query(`
        SELECT COUNT(*) AS count
        FROM information_schema.tables
        WHERE table_schema = 'public'
          AND table_name IN ('root_staff_role_permissions', 'root_staff_user_permissions')
    `);
    if (Number(permissionTables.rows[0].count) !== 2) return false;

    let permissionRow = null;
    const staffUserId = Number(claims.staffUserId);
    if (Number.isSafeInteger(staffUserId) && staffUserId > 0) {
        const userPermission = await pool.query(
            'SELECT sections_json FROM root_staff_user_permissions WHERE user_id = $1',
            [staffUserId]
        );
        permissionRow = userPermission.rows[0] || null;
    }
    if (!permissionRow) {
        const rolePermission = await pool.query(
            'SELECT sections_json FROM root_staff_role_permissions WHERE lower(role) = lower($1)',
            [String(claims.role || '')]
        );
        permissionRow = rolePermission.rows[0] || null;
    }
    if (!permissionRow) return false;

    const sections = JSON.parse(permissionRow.sections_json);
    if (!Array.isArray(sections)) {
        throw new Error('Saved Root dashboard permissions are invalid.');
    }
    return sections.includes('live-chat');
}

async function requireOperator(req, res, next) {
    const rawCookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!rawCookie) {
        return res.status(401).json({ success: false, message: 'Operator sign-in required.' });
    }
    let token;
    try {
        token = decodeURIComponent(rawCookie.slice('root_admin_session='.length));
    } catch (error) {
        return res.status(401).json({ success: false, message: 'Invalid operator session.' });
    }
    const claims = await verifyToken(token);
    if (!claims || claims.scope !== 'root-admin' || !claims.uname || !claims.role) {
        return res.status(403).json({ success: false, message: 'You are not allowed to manage support chats.' });
    }
    try {
        if (!await hasLiveChatDashboardAccess(claims)) {
            return res.status(403).json({ success: false, message: 'Your staff account does not have access to Live Chat.' });
        }
    } catch (error) {
        console.error('[LIVE CHAT] Could not verify dashboard permissions:', error.message);
        return res.status(500).json({ success: false, message: 'Could not verify Live Chat permissions.' });
    }
    req.chatOperator = { username: String(claims.uname).slice(0, 80) };
    next();
}

function parseUserId(value) {
    const userId = Number(value);
    return Number.isSafeInteger(userId) && userId > 0 ? userId : null;
}

function getMessageBody(body) {
    return typeof body.message === 'string' ? body.message.trim() : '';
}

function handleDatabaseError(res, error, operation) {
    console.error(`[LIVE CHAT] ${operation} failed:`, error.message);
    return res.status(500).json({ success: false, message: 'The chat service could not complete the request.' });
}

async function rollbackChatTransaction(client, operation) {
    try {
        await client.query('ROLLBACK');
    } catch (rollbackError) {
        console.error(`[LIVE CHAT] Could not roll back ${operation}:`, rollbackError.message);
    }
}

async function ensureLoginWelcome(player) {
    const siteName = await getSiteBrandName();
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        await client.query(`
            UPDATE live_chat_messages
            SET message = REPLACE(message, '[object Promise]', $2)
            WHERE user_id = $1 AND sender_type = 'ai' AND message LIKE '%[object Promise]%'
        `, [player.userId, siteName || 'Support']);
        const inserted = await client.query(`
            INSERT INTO live_chat_welcome_sessions (user_id, session_id)
            VALUES ($1, $2)
            ON CONFLICT (user_id, session_id) DO NOTHING
            RETURNING user_id
        `, [player.userId, player.sessionId]);
        if (!inserted.rowCount) {
            await client.query('COMMIT');
            return false;
        }

        await client.query(`
            INSERT INTO live_chat_messages (user_id, sender_type, sender_name, message, read_by_user, read_by_admin)
            VALUES ($1, 'ai', 'AI Support', $2, 0, 1)
        `, [
            player.userId,
            `Hello ${player.username}! I am your ${siteName || 'support'} assistant. Ask me about games, sign-in, bonuses, deposits, and withdrawals.\n\nሰላም ${player.username}! እኔ የ${siteName || 'ድጋፍ'} አጋዥ ነኝ። ስለ ጨዋታዎች፣ መግቢያ፣ ቡኒስ እና ተቀማጭ/ውርጃ መጠየቅ ይችላሉ። የይለፍ ቃል ወይም OTP በቻት አይጋሩ።`
        ]);
        await client.query('COMMIT');
        return true;
    } catch (error) {
        await rollbackChatTransaction(client, 'welcome message');
        throw error;
    } finally {
        client.release();
    }
}

async function createSingleLanguageKnowledgeReply(message) {
    const lang = detectMessageLanguage(message);
    const question = String(message || '').toLowerCase().replace(/[’']/g, '\'');
    const siteName = await getSiteBrandName();
    const supportName = siteName ? `${siteName} Support` : 'Support';

    if (lang === 'am') {
        if (/\b(ሰላም|hi|hello|hey|good morning|good afternoon|good evening)\b/.test(question) || /\b(ሰላም|hello)\b/.test(message)) {
            return `ሰላም! እኔ ${siteName || 'የድጋፍ አጋዥ'} ነኝ። ስለ ጨዋታዎች፣ መግቢያ፣ ቡኒየስ እና ተቀማጭ/ውርጃ ደረጃዎች እርዳታ ልሰጥዎ እችላለሁ። ምን እንደሚያስፈልግዎ ነግሩኝ?`;
        }
        if (/\b(ሰው|agent|operator|person|representative|support staff|አማካሪ|ድጋፍ)\b/.test(question)) {
            return 'መልእክትዎ ለሰው ድጋፍ ቡድን የተላለፈ ነው፤ ኦፕሬተር እዚህ ማቀጣጠል ይችላል። የይለፍ ቃል ወይም OTP አይጋሩ።';
        }
        if (/\b(game|games|play|bingo|spin.?win|keshkesh|speed.?bingo|ጨዋታ|ቢንጎ|ስፒን|ኬሽኬሽ)\b/.test(question)) {
            return `${siteName || 'ይህ ድረ-ገጽ'} ስፒን ዊን፣ ቢንጎ፣ ስፒድ ቢንጎ እና ኬሽኬሽን ያቀርባል። ከጨዋታዎች ምርጫ ውስጥ ይጀምሩ።`;
        }
        if (/\b(deposit|withdraw|withdrawal|cash.?out|otp|payment|fund|money|balance|transaction|ተቀማጭ|ውርጃ|ገንዘብ|ተመላሽ|ኦቲፒ|ክፍያ)\b/.test(question)) {
            return 'ለተቀማጭ እና ውርጃ ጥያቄዎች OTP ማረጋገጫ ይጠቅማል። ቀሪ ምንድን እንደሚሆን እና የሂሳብ እና የገንዘብ መረጃን እራስዎ አላይም፤ የሰው ድጋፍ ቡድን ይመርምራል። OTP ወይም የክፍያ መረጃ አይጋሩ።';
        }
        if (/\b(sign.?up|register|log.?in|login|account|password|phone|forgot|reset|መመዝገብ|መግቢያ|አካውንት|የይለፍ ቃል|ስልክ)\b/.test(question)) {
            return 'በስልክ ቁጥር መመዝገብ እና መግቢያ ይቻላል። በትክክለኛው ደረጃ ላይ ከተገናኙ የሚያስፈልገውን ነገር እና ምን ችግር እንዳለ ይግለጹ፤ የሰው ድጋፍ ቡድን ይረዳል። የይለፍ ቃል ወይም OTP አይጋሩ።';
        }
        if (/\b(bonus|gift|promotion|promo|reward|free spin|ቡኒስ|ስጦታ|ማስተዋወቂያ|ሽልማት|ነፃ ስፒን)\b/.test(question)) {
            return 'በቡኒስ ምናሌ ውስጥ የሚገኙትን ስጦታዎች፣ ማስተዋወቂያዎች እና ነፃ ስፒን እይታዎችን ይመልከቱ። የእውቅና ሁኔታ ለአካውንት ልዩ ሊሆን ይችላል፤ የሰው ድጋፍ ቡድን መረጃ ሊፈልግ ይችላል።';
        }
        if (/\b(error|bug|broken|not working|doesn.t work|can.t|cannot|stuck|loading|technical|ስህተት|ችግር|አልሰራም|አይሰራም|ተጠጣ|መጫን)\b/.test(question)) {
            return 'እንደሚያስተካክሉ እርስዎ ችግሩን እየገጠመዎት ነው። ገጹን እንደገና ያስጀምሩ እና ከየትኛው ገጽ ወይም ጨዋታ ጋር ችግር እንዳለ እና ምን ስህተት እንዳለ ይግለጹ። ይህ መልእክት ደግሞ ለድጋፍ ቡድን ይላል።';
        }
        return 'እናመሰግናለን። ስለ ጨዋታዎች፣ መመዝገብ እና መግቢያ፣ ቡኒስ እና ተቀማጭ/ውርጃ ደረጃዎች እርዳታ ልሰጥዎ እችላለሁ። ለአካውንት ወይም የገንዘብ መረጃ አስፈላጊ ከሆነ ሰው ድጋፍ ቡድን መመርመር ያስፈልጋል። የይለፍ ቃል ወይም OTP አይጋሩ።';
    }

    if (/\b(hi|hello|hey|good morning|good afternoon|good evening)\b/.test(question)) {
        return `Hello! I’m ${supportName}. I can help with games, sign-in, bonuses, and deposit or withdrawal steps. What do you need help with?`;
    }
    if (/\b(human|agent|operator|person|representative|support staff)\b/.test(question)) {
        return 'Your message is available to our human support team, and an operator can continue here. Please do not share your password or one-time code.';
    }
    if (/\b(game|games|play|bingo|spin.?win|keshkesh|speed.?bingo)\b/.test(question)) {
        return `${siteName || 'This website'} offers Spin Win, Bingo, Speed Bingo, and Keshkesh. Choose a game from the Games menu to get started.`;
    }
    if (/\b(deposit|withdraw|withdrawal|cash.?out|otp|payment|fund|money|balance|transaction)\b/.test(question)) {
        return 'Deposit and withdrawal requests use OTP verification. I cannot view your balance or transaction status, but your message is saved for a human support operator to check. Never share your OTP or payment details in chat.';
    }
    if (/\b(sign.?up|register|log.?in|login|account|password|phone|forgot|reset)\b/.test(question)) {
        return 'You can sign up and log in with your phone number. If you are stuck on a specific sign-in step, describe what you see and a human support operator can help. Never share your password or one-time code in chat.';
    }
    if (/\b(bonus|gift|promotion|promo|reward|free spin)\b/.test(question)) {
        return 'Check the Bonus menu for available gifts, promotions, and free-spin offers. Offer eligibility can vary by account; a human support operator can check your account-specific question.';
    }
    if (/\b(error|bug|broken|not working|doesn.t work|can.t|cannot|stuck|loading|technical)\b/.test(question)) {
        return 'Sorry you are having trouble. Please refresh the page and try again, then tell me which page or game is affected and what error you see. Your message is also available to the support team.';
    }
    return 'Thanks for your message. I can help with games, sign-up and login, bonuses, and deposit or withdrawal steps. Tell me which one you need help with and what happened. For account or transaction checks, a human support operator will need to review it. Please do not share passwords or OTPs.';
}

async function createKnowledgeReply(message) {
    const lang = detectMessageLanguage(message);
    const singleLanguageReply = await createSingleLanguageKnowledgeReply(message);
    if (lang === 'am') {
        return `I can help with games, sign-in, bonuses, deposits, and withdrawals. For account balances or transaction issues, a human support operator needs to review it. Please do not share passwords or OTPs.\n\n${singleLanguageReply}`;
    }
    return `${singleLanguageReply}\n\nእርስዎ ስለ ጨዋታዎች፣ መግቢያ፣ ቡኒስ እና ተቀማጭ/ውርጃ ጥያቄ መጠየቅ ይችላሉ። የአካውንት ቀሪ ክፍያ ወይም የገንዘብ ሁኔታን የሰው ድጋፍ ቡድን መፈተሽ ይኖርበታል። የይለፍ ቃል ወይም OTP አይጋሩ።`;
}

async function formatBilingualReply(reply) {
    const cleaned = String(reply || '').replace(/\r/g, '').trim();
    if (!cleaned) return '';
    const sections = cleaned.split(/\n\s*\n/).map(section => section.trim()).filter(Boolean);
    if (sections.length >= 2) {
        const first = sections[0];
        const second = sections.slice(1).join('\n\n');
        const firstHasAmharic = /[\u1200-\u137F]/.test(first);
        const secondHasAmharic = /[\u1200-\u137F]/.test(second);
        if (!firstHasAmharic && secondHasAmharic) {
            return `${first}\n\n${second}`.slice(0, MAX_MESSAGE_LENGTH);
        }
        if (firstHasAmharic && !secondHasAmharic) {
            return `${second}\n\n${first}`.slice(0, MAX_MESSAGE_LENGTH);
        }
    }
    const fallback = await createKnowledgeReply(cleaned);
    return fallback.slice(0, MAX_MESSAGE_LENGTH);
}

async function createAiReply(userId, message) {
    const apiKey = process.env.OPENAI_API_KEY;
    if (!apiKey || !apiKey.trim()) {
        if (!warnedMissingAiKey) {
            console.warn('[LIVE CHAT AI] OPENAI_API_KEY is not configured; using built-in support replies.');
            warnedMissingAiKey = true;
        }
        return null;
    }

    try {
        const historyResult = await pool.query(`
            SELECT sender_type, message
            FROM live_chat_messages
            WHERE user_id = $1
            ORDER BY id DESC
            LIMIT 12
        `, [userId]);
        const history = historyResult.rows.reverse();
        const replyLanguage = detectMessageLanguage(message) === 'am' ? 'Amharic' : 'English';
        const siteName = await getSiteBrandName();
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                model: process.env.OPENAI_MODEL || 'gpt-4o-mini',
                messages: [
                    {
                        role: 'system',
                        content: `You are the first-line support assistant for ${siteName || 'this website'}. Use this verified, recently refreshed platform information: ${await getPlatformKnowledge()} Always answer every normal question in exactly two parts: the complete English answer first, then a blank line, then the complete Amharic answer below. The English and Amharic answers must contain the same meaning. Do not put headings or labels. Be clear and brief. The player's current message language is ${replyLanguage}. Never claim to inspect account, payment, ticket, or transaction records. Do not request passwords, one-time codes, full payment-card details, or account credentials. If the issue is account-specific, unclear, urgent, or not answerable from the verified information, say a human support operator will help and do not guess.`
                    },
                    ...history.map(item => ({
                        role: item.sender_type === 'user' ? 'user' : 'assistant',
                        content: item.message
                    }))
                ],
                max_tokens: 350,
                temperature: 0.3
            }),
            signal: AbortSignal.timeout(20000)
        });
        if (!response.ok) {
            console.error(`[LIVE CHAT AI] OpenAI returned HTTP ${response.status}.`);
            return null;
        }
        const result = await response.json();
        const reply = result.choices && result.choices[0] && result.choices[0].message &&
            result.choices[0].message.content;
        return typeof reply === 'string' && reply.trim()
            ? await formatBilingualReply(reply)
            : null;
    } catch (error) {
        console.error('[LIVE CHAT AI] Reply generation failed:', error.message);
        return null;
    }
}

router.get('/player/unread-count', requirePlayer, async (req, res) => {
    try {
        await ensureLoginWelcome(req.chatPlayer);
        const result = await pool.query(`
            SELECT COUNT(*) AS unread_count
            FROM live_chat_messages
            WHERE user_id = $1
              AND sender_type IN ('admin', 'ai')
              AND read_by_user = 0
        `, [req.chatPlayer.userId]);
        return res.json({ success: true, unreadCount: Number(result.rows[0].unread_count || 0) });
    } catch (error) {
        return handleDatabaseError(res, error, 'load player unread message count');
    }
});

router.get('/player/messages', requirePlayer, async (req, res) => {
    try {
        await ensureLoginWelcome(req.chatPlayer);
        const result = await pool.query(`
            SELECT id, user_id, sender_type, sender_name AS username, message, created_at AS timestamp
            FROM live_chat_messages
            WHERE user_id = $1
            ORDER BY id ASC
        `, [req.chatPlayer.userId]);
        await pool.query(`
            UPDATE live_chat_messages
            SET read_by_user = 1
            WHERE user_id = $1 AND sender_type IN ('admin', 'ai')
        `, [req.chatPlayer.userId]);
        return res.json({ success: true, messages: result.rows });
    } catch (error) {
        return handleDatabaseError(res, error, 'load player messages');
    }
});

router.post('/player/messages', requirePlayer, async (req, res) => {
    const message = getMessageBody(req.body || {});
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ success: false, message: 'Messages must be between 1 and 2000 characters.' });
    }

    try {
        const client = await pool.connect();
        let id;
        try {
            await client.query('BEGIN');
            await client.query(`
                INSERT INTO live_chat_conversations (user_id, username, status, updated_at, resolved_at)
                VALUES ($1, $2, 'open', CURRENT_TIMESTAMP, NULL)
                ON CONFLICT(user_id) DO UPDATE SET
                    username = EXCLUDED.username,
                    status = 'open',
                    updated_at = CURRENT_TIMESTAMP,
                    resolved_at = NULL
            `, [req.chatPlayer.userId, req.chatPlayer.username]);
            const inserted = await client.query(`
                INSERT INTO live_chat_messages (user_id, sender_type, sender_name, message, read_by_user, read_by_admin)
                VALUES ($1, 'user', $2, $3, 1, 0)
                RETURNING id
            `, [req.chatPlayer.userId, req.chatPlayer.username, message]);
            id = inserted.rows[0].id;
            await client.query('COMMIT');
        } catch (error) {
            await rollbackChatTransaction(client, 'player message');
            throw error;
        } finally {
            client.release();
        }
        const aiReply = (await createAiReply(req.chatPlayer.userId, message)) ||
            await createKnowledgeReply(message);
        await pool.query(`
            INSERT INTO live_chat_messages (user_id, sender_type, sender_name, message, read_by_user, read_by_admin)
            VALUES ($1, 'ai', 'AI Support', $2, 0, 1)
        `, [req.chatPlayer.userId, aiReply]);
        await pool.query(`
            UPDATE live_chat_conversations SET updated_at = CURRENT_TIMESTAMP WHERE user_id = $1
        `, [req.chatPlayer.userId]);
        return res.status(201).json({ success: true, id, assistantReplied: true });
    } catch (error) {
        return handleDatabaseError(res, error, 'save player message');
    }
});

router.get('/admin/stats', requireOperator, async (req, res) => {
    try {
        const statsResult = await pool.query(`
            SELECT
                SUM(CASE WHEN status = 'open' THEN 1 ELSE 0 END) AS active_chats,
                SUM(CASE WHEN status = 'open' AND EXISTS (
                    SELECT 1 FROM live_chat_messages m
                    WHERE m.user_id = c.user_id AND m.sender_type = 'user' AND m.read_by_admin = 0
                ) THEN 1 ELSE 0 END) AS pending_chats,
                SUM(CASE WHEN status = 'resolved' AND resolved_at::date = CURRENT_DATE THEN 1 ELSE 0 END) AS resolved_today
            FROM live_chat_conversations c
        `);
        const totalResult = await pool.query('SELECT COUNT(*) AS total_messages FROM live_chat_messages');
        const stats = statsResult.rows[0];
        const total = totalResult.rows[0];
        return res.json({
            success: true,
            stats: {
                active_chats: Number(stats.active_chats || 0),
                pending_chats: Number(stats.pending_chats || 0),
                resolved_today: Number(stats.resolved_today || 0),
                total_messages: Number(total.total_messages || 0)
            }
        });
    } catch (error) {
        return handleDatabaseError(res, error, 'load operator statistics');
    }
});

router.get('/admin/conversations', requireOperator, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT c.user_id, c.username, c.status,
                   COALESCE(MAX(m.created_at), c.updated_at) AS last_message_time,
                   (SELECT COUNT(*) FROM live_chat_messages unread
                    WHERE unread.user_id = c.user_id
                      AND unread.sender_type = 'user' AND unread.read_by_admin = 0) AS unread_count,
                   (SELECT last.message FROM live_chat_messages last
                    WHERE last.user_id = c.user_id ORDER BY last.id DESC LIMIT 1) AS last_message,
                   (SELECT last.sender_type FROM live_chat_messages last
                    WHERE last.user_id = c.user_id ORDER BY last.id DESC LIMIT 1) AS last_sender
            FROM live_chat_conversations c
            LEFT JOIN live_chat_messages m ON m.user_id = c.user_id
            GROUP BY c.user_id
            ORDER BY last_message_time DESC
        `);
        return res.json({ success: true, chats: result.rows });
    } catch (error) {
        return handleDatabaseError(res, error, 'load operator conversations');
    }
});

router.get('/admin/conversations/:userId/messages', requireOperator, async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid player ID.' });
    try {
        const result = await pool.query(`
            SELECT id, user_id, sender_type, sender_name AS username, message, created_at AS timestamp
            FROM live_chat_messages
            WHERE user_id = $1
            ORDER BY id ASC
        `, [userId]);
        await pool.query(`
            UPDATE live_chat_messages
            SET read_by_admin = 1
            WHERE user_id = $1 AND sender_type = 'user'
        `, [userId]);
        return res.json({ success: true, messages: result.rows });
    } catch (error) {
        return handleDatabaseError(res, error, 'load operator messages');
    }
});

router.post('/admin/conversations/:userId/messages', requireOperator, async (req, res) => {
    const userId = parseUserId(req.params.userId);
    const message = getMessageBody(req.body || {});
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid player ID.' });
    if (!message || message.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ success: false, message: 'Messages must be between 1 and 2000 characters.' });
    }
    try {
        const conversation = await pool.query('SELECT user_id FROM live_chat_conversations WHERE user_id = $1', [userId]);
        if (!conversation.rows.length) return res.status(404).json({ success: false, message: 'Conversation not found.' });
        await pool.query(`
            INSERT INTO live_chat_messages (user_id, sender_type, sender_name, message, read_by_user, read_by_admin)
            VALUES ($1, 'admin', $2, $3, 0, 1)
        `, [userId, req.chatOperator.username, message]);
        await pool.query(`
            UPDATE live_chat_conversations
            SET status = 'open', updated_at = CURRENT_TIMESTAMP, resolved_at = NULL
            WHERE user_id = $1
        `, [userId]);
        return res.status(201).json({ success: true });
    } catch (error) {
        return handleDatabaseError(res, error, 'save operator message');
    }
});

router.post('/admin/conversations/:userId/resolve', requireOperator, async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid player ID.' });
    try {
        const result = await pool.query(`
            UPDATE live_chat_conversations
            SET status = 'resolved', updated_at = CURRENT_TIMESTAMP, resolved_at = CURRENT_TIMESTAMP
            WHERE user_id = $1
        `, [userId]);
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Conversation not found.' });
        return res.json({ success: true });
    } catch (error) {
        return handleDatabaseError(res, error, 'resolve conversation');
    }
});

router.delete('/admin/conversations/:userId', requireOperator, async (req, res) => {
    const userId = parseUserId(req.params.userId);
    if (!userId) return res.status(400).json({ success: false, message: 'Invalid player ID.' });
    try {
        const client = await pool.connect();
        let result;
        try {
            await client.query('BEGIN');
            await client.query('DELETE FROM live_chat_messages WHERE user_id = $1', [userId]);
            result = await client.query('DELETE FROM live_chat_conversations WHERE user_id = $1', [userId]);
            await client.query('COMMIT');
        } catch (error) {
            await rollbackChatTransaction(client, 'conversation deletion');
            throw error;
        } finally {
            client.release();
        }
        if (!result.rowCount) return res.status(404).json({ success: false, message: 'Conversation not found.' });
        return res.json({ success: true });
    } catch (error) {
        return handleDatabaseError(res, error, 'delete conversation');
    }
});

router.delete('/admin/conversations', requireOperator, async (req, res) => {
    try {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query('DELETE FROM live_chat_messages');
            await client.query('DELETE FROM live_chat_conversations');
            await client.query('DELETE FROM live_chat_welcome_sessions');
            await client.query('COMMIT');
        } catch (error) {
            await rollbackChatTransaction(client, 'conversation cleanup');
            throw error;
        } finally {
            client.release();
        }
        return res.json({ success: true });
    } catch (error) {
        return handleDatabaseError(res, error, 'clear conversations');
    }
});

module.exports = router;
