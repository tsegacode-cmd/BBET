const express = require('express');
const { pool, createPostgresCompatDatabase } = require('../database/db');
const path = require('path');
const crypto = require('crypto');
const authToken = require('./auth-token');

const router = express.Router();
const dbPath = process.env.DB_PATH || path.join(__dirname, '../database/kasa_games.db');
const READ_ROLES = new Set(['superroot', 'admin', 'marketer', 'finisher', 'it', 'auditor', 'support', 'viewer']);
const WRITE_ROLES = new Set(['superroot', 'admin', 'marketer']);
const DEFAULT_SETTINGS = {
    enabled: 0,
    show_play_bar: 1,
    non_stop_enabled: 0,
    schedule_mode: 'daily',
    start_date: '2026-01-01',
    end_date: '2099-12-31',
    daily_start: '00:00',
    daily_end: '23:59',
    question_count: 2,
    answer_seconds: 20,
    difficulty: 'mixed',
    prize_amount: 10,
    world_percent: 10,
    min_deposit_period: 'none',
    min_deposit_amount: 0,
    active_user_period: 'none',
    updated_at: null
};
const QUESTION_REFILL_TIMEOUT_MS = 10000;
const MAX_QUESTION_REFILL_RESPONSE_BYTES = 256 * 1024;
const QUESTION_REFILL_CHECK_INTERVAL_MS = 60000;
let questionRefillPromise = null;
let questionRefillQueued = false;
let lastQuestionRefillCheckAt = 0;
const SEED_QUESTIONS = [
    ['ethiopia', 'am', 'choice', 'easy', 'የኢትዮጵያ ዋና ከተማ የት ናት?', ['አዲስ አበባ', 'ጎንደር', 'ሐዋሳ', 'መቀሌ'], 'አዲስ አበባ', 'አዲስ አበባ የኢትዮጵያ ዋና ከተማ ናት።'],
    ['ethiopia', 'am', 'true_false', 'easy', 'አማርኛ በኢትዮጵያ ከሚነገሩ ቋንቋዎች አንዱ ነው።', ['እውነት', 'ሐሰት'], 'እውነት', 'አማርኛ በኢትዮጵያ የሚነገር ቋንቋ ነው።'],
    ['ethiopia', 'am', 'fill_blank', 'easy', 'የኢትዮጵያ የባንዲራ ቀለሞች አረንጓዴ፣ ቢጫ እና ____ ናቸው።', [], 'ቀይ', 'የባንዲራው ሶስተኛ ቀለም ቀይ ነው።'],
    ['ethiopia', 'am', 'choice', 'medium', 'የኢትዮጵያ አዲስ ዓመት በየትኛው ወር ይከበራል?', ['መስከረም', 'ጥር', 'ሚያዝያ', 'ሰኔ'], 'መስከረም', 'ኢትዮጵያ አዲስ ዓመት በመስከረም ይከበራል።'],
    ['ethiopia', 'am', 'choice', 'medium', 'ላሊበላ በተለይ በምን ይታወቃል?', ['በድንጋይ የተቆረጡ ቤተክርስቲያናት', 'በባሕር ዳርቻ', 'በበረዶ ተራራ', 'በዘመናዊ ሰማይ ጠቀስ ሕንፃዎች'], 'በድንጋይ የተቆረጡ ቤተክርስቲያናት', 'ላሊበላ በድንጋይ የተቆረጡ ታሪካዊ ቤተክርስቲያናት ይታወቃል።'],
    ['ethiopia', 'am', 'spelling', 'medium', 'የኢትዮጵያን ትልቁን ሐይቅ ስም በትክክል ይጻፉ።', [], 'ጣና', 'ጣና ሐይቅ በኢትዮጵያ ትልቁ ሐይቅ ነው።'],
    ['ethiopia', 'am', 'true_false', 'medium', 'አክሱም በሰሜናዊ ኢትዮጵያ ይገኛል።', ['እውነት', 'ሐሰት'], 'እውነት', 'አክሱም በትግራይ ክልል ይገኛል።'],
    ['ethiopia', 'am', 'choice', 'medium', 'ኢትዮጵያ በየትኛው አህጉር ትገኛለች?', ['አፍሪካ', 'እስያ', 'አውሮፓ', 'ደቡብ አሜሪካ'], 'አፍሪካ', 'ኢትዮጵያ በአፍሪካ ቀንድ ትገኛለች።'],
    ['ethiopia', 'am', 'fill_blank', 'easy', 'ቡና በኢትዮጵያ የታሪክ እና የባህል ክፍል ነው፤ የቡና ሥነ ሥርዓት በአማርኛ ____ ይባላል።', [], 'ቡና ሥነ ሥርዓት', 'ቡና ሥነ ሥርዓት በብዙ ኢትዮጵያውያን ቤቶች የሚከበር ባህል ነው።'],
    ['ethiopia', 'am', 'choice', 'hard', 'ኢትዮጵያ በተለምዶ ስንት ወራት ያለው የቀን መቁጠሪያ ትጠቀማለች?', ['13', '12', '10', '14'], '13', 'የኢትዮጵያ የቀን መቁጠሪያ 13 ወራት አሉት።'],
    ['ethiopia', 'am', 'true_false', 'hard', 'የኢትዮጵያ ባንዲራ ቀለሞች ከታች ወደ ላይ ቢጫ፣ አረንጓዴ፣ ቀይ ናቸው።', ['እውነት', 'ሐሰት'], 'ሐሰት', 'ከላይ ወደ ታች አረንጓዴ፣ ቢጫ፣ ቀይ ናቸው።'],
    ['ethiopia', 'am', 'choice', 'hard', 'የኢትዮጵያ ተራራ ሩስ በየትኛው ክልል ይገኛል?', ['በአማራ ክልል', 'በአፋር ክልል', 'በሶማሌ ክልል', 'በጋምቤላ ክልል'], 'በአማራ ክልል', 'ሩስ በሰሜን ኢትዮጵያ በሰሜን ጎንደር ዞን ይገኛል።'],
    ['ethiopia', 'am', 'spelling', 'easy', 'የኢትዮጵያ ዋና ከተማን ስም በአማርኛ ይጻፉ።', [], 'አዲስ አበባ', 'ዋና ከተማዋ አዲስ አበባ ናት።'],
    ['ethiopia', 'am', 'choice', 'medium', 'ኢትዮጵያ ከየትኛው ባሕር ጋር ታሪካዊ ግንኙነት ነበራት?', ['ቀይ ባሕር', 'ጥቁር ባሕር', 'ካስፒያን ባሕር', 'የሰሜን ባሕር'], 'ቀይ ባሕር', 'የኢትዮጵያ ታሪካዊ የቀይ ባሕር ወደቦች ግንኙነት ነበራት።'],
    ['ethiopia', 'am', 'true_false', 'easy', 'የኢትዮጵያ ብሔራዊ ቋንቋ አማርኛ ነው።', ['እውነት', 'ሐሰት'], 'ሐሰት', 'ኢትዮጵያ ብዙ ቋንቋዎች ያሏት አገር ናት።'],
    ['ethiopia', 'am', 'choice', 'medium', 'በኢትዮጵያ የቡና ባህል ውስጥ ብዙ ጊዜ ስንት ዙር ቡና ይቀርባል?', ['ሶስት', 'አንድ', 'ሁለት', 'አምስት'], 'ሶስት', 'በባህላዊ የቡና ሥነ ሥርዓት ሶስት ዙር ይቀርባል።'],
    ['world', 'en', 'choice', 'easy', 'Which planet is known as the Red Planet?', ['Mars', 'Venus', 'Jupiter', 'Mercury'], 'Mars', 'Mars appears reddish because of iron-rich dust on its surface.'],
    ['world', 'en', 'true_false', 'easy', 'The Pacific Ocean is the largest ocean on Earth.', ['True', 'False'], 'True', 'The Pacific Ocean is the largest and deepest ocean.'],
    ['world', 'en', 'fill_blank', 'medium', 'The capital city of Japan is ____.', [], 'Tokyo', 'Tokyo is the capital of Japan.'],
    ['world', 'en', 'choice', 'medium', 'How many sides does a hexagon have?', ['5', '6', '7', '8'], '6', 'A hexagon has six sides.']
];

router.use(express.json({ limit: '1mb' }));

function getDB(client) {
    return createPostgresCompatDatabase(client);
}

async function run(db, sql, params = []) {
    const result = await db.query(sql, params);
    return {
        changes: result.rowCount,
        lastID: result.rows[0] && result.rows[0].id,
        rows: result.rows
    };
}

async function get(db, sql, params = []) {
    const result = await db.query(sql, params);
    return result.rows[0];
}

async function all(db, sql, params = []) {
    const result = await db.query(sql, params);
    return result.rows;
}

async function ensureSchema(db) {
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        enabled INTEGER NOT NULL DEFAULT 0,
        show_play_bar INTEGER NOT NULL DEFAULT 1,
        non_stop_enabled INTEGER NOT NULL DEFAULT 0,
        schedule_mode TEXT NOT NULL DEFAULT 'daily',
        start_date TEXT NOT NULL DEFAULT '2026-01-01',
        end_date TEXT NOT NULL DEFAULT '2099-12-31',
        daily_start TEXT NOT NULL DEFAULT '00:00',
        daily_end TEXT NOT NULL DEFAULT '23:59',
        question_count INTEGER NOT NULL DEFAULT 2,
        answer_seconds INTEGER NOT NULL DEFAULT 20,
        difficulty TEXT NOT NULL DEFAULT 'mixed',
        prize_amount REAL NOT NULL DEFAULT 10,
        world_percent INTEGER NOT NULL DEFAULT 10,
        min_deposit_period TEXT NOT NULL DEFAULT 'none',
        min_deposit_amount REAL NOT NULL DEFAULT 0,
        active_user_period TEXT NOT NULL DEFAULT 'none',
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_questions (
        id BIGSERIAL PRIMARY KEY,
        category TEXT NOT NULL,
        locale TEXT NOT NULL,
        question_type TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        prompt TEXT NOT NULL,
        choices_json TEXT NOT NULL DEFAULT '[]',
        answer TEXT NOT NULL,
        accepted_json TEXT NOT NULL DEFAULT '[]',
        explanation TEXT NOT NULL DEFAULT '',
        active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_questions (
        id BIGSERIAL PRIMARY KEY,
        question_hash TEXT NOT NULL UNIQUE,
        source TEXT NOT NULL DEFAULT 'admin',
        category TEXT NOT NULL,
        locale TEXT NOT NULL,
        question_type TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        prompt TEXT NOT NULL,
        choices_json TEXT NOT NULL DEFAULT '[]',
        answer TEXT NOT NULL,
        accepted_json TEXT NOT NULL DEFAULT '[]',
        explanation TEXT NOT NULL DEFAULT '',
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
        created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(db, `CREATE INDEX IF NOT EXISTS idx_quiz_questions_active_category_difficulty
        ON quiz_questions (is_active, category, difficulty)`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_attempts (
        id TEXT PRIMARY KEY,
        user_id BIGINT NOT NULL,
        event_key TEXT NOT NULL,
        question_ids_json TEXT NOT NULL,
        question_count INTEGER NOT NULL,
        current_index INTEGER NOT NULL DEFAULT 0,
        correct_count INTEGER NOT NULL DEFAULT 0,
        prize_amount REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'in_progress',
        payout REAL NOT NULL DEFAULT 0,
        calendar_year INTEGER NOT NULL DEFAULT 2026,
        round_no INTEGER NOT NULL DEFAULT 1,
        question_started_at TEXT,
        timer_seconds INTEGER NOT NULL DEFAULT 20,
        started_at TEXT NOT NULL,
        completed_at TEXT,
        UNIQUE (user_id, event_key)
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_answers (
        id BIGSERIAL PRIMARY KEY,
        attempt_id TEXT NOT NULL,
        question_id BIGINT NOT NULL,
        question_number INTEGER NOT NULL,
        answer TEXT NOT NULL,
        is_correct INTEGER NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (attempt_id, question_number)
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_wallet_ledger (
        id BIGSERIAL PRIMARY KEY,
        attempt_id TEXT NOT NULL UNIQUE,
        user_id BIGINT NOT NULL,
        amount REAL NOT NULL,
        wallet_before REAL NOT NULL,
        wallet_after REAL NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_player_rounds (
        user_id BIGINT NOT NULL,
        calendar_year INTEGER NOT NULL,
        round_no INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
        PRIMARY KEY (user_id, calendar_year)
    )`);
    await run(db, `CREATE TABLE IF NOT EXISTS quiz_bonus_question_history (
        user_id BIGINT NOT NULL,
        calendar_year INTEGER NOT NULL,
        round_no INTEGER NOT NULL,
        prompt_key TEXT NOT NULL,
        question_id BIGINT NOT NULL,
        assigned_at TEXT NOT NULL,
        PRIMARY KEY (user_id, calendar_year, prompt_key)
    )`);
    const ensureColumn = async (table, name, definition) => {
        const columns = await all(db, `SELECT column_name AS name
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = $1`, [table]);
        if (!columns.some(column => column.name === name)) {
            await run(db, `ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${name} ${definition}`);
        }
    };
    await ensureColumn('quiz_bonus_settings', 'show_play_bar', 'INTEGER NOT NULL DEFAULT 1');
    await ensureColumn('quiz_bonus_settings', 'answer_seconds', 'INTEGER NOT NULL DEFAULT 20');
    await ensureColumn('quiz_bonus_settings', 'non_stop_enabled', 'INTEGER NOT NULL DEFAULT 0');
    await ensureColumn('quiz_bonus_settings', 'min_deposit_period', "TEXT NOT NULL DEFAULT 'none'");
    await ensureColumn('quiz_bonus_settings', 'min_deposit_amount', 'REAL NOT NULL DEFAULT 0');
    await ensureColumn('quiz_bonus_settings', 'active_user_period', "TEXT NOT NULL DEFAULT 'none'");
    await ensureColumn('quiz_bonus_wallet_ledger', 'wallet_type', "TEXT NOT NULL DEFAULT 'balance'");
    await ensureColumn('quiz_bonus_attempts', 'calendar_year', 'INTEGER NOT NULL DEFAULT 2026');
    await ensureColumn('quiz_bonus_attempts', 'round_no', 'INTEGER NOT NULL DEFAULT 1');
    await ensureColumn('quiz_bonus_attempts', 'question_started_at', 'TEXT');
    await ensureColumn('quiz_bonus_attempts', 'timer_seconds', 'INTEGER NOT NULL DEFAULT 20');
    await run(db, `INSERT INTO quiz_bonus_settings
        (id, enabled, non_stop_enabled, schedule_mode, start_date, end_date, daily_start, daily_end,
         question_count, answer_seconds, difficulty, prize_amount, world_percent,
         min_deposit_period, min_deposit_amount, active_user_period)
        VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) ON CONFLICT DO NOTHING`,
    [DEFAULT_SETTINGS.enabled, DEFAULT_SETTINGS.non_stop_enabled, DEFAULT_SETTINGS.schedule_mode, DEFAULT_SETTINGS.start_date,
        DEFAULT_SETTINGS.end_date, DEFAULT_SETTINGS.daily_start, DEFAULT_SETTINGS.daily_end,
        DEFAULT_SETTINGS.question_count, DEFAULT_SETTINGS.answer_seconds, DEFAULT_SETTINGS.difficulty,
        DEFAULT_SETTINGS.prize_amount, DEFAULT_SETTINGS.world_percent, DEFAULT_SETTINGS.min_deposit_period,
        DEFAULT_SETTINGS.min_deposit_amount, DEFAULT_SETTINGS.active_user_period]);
    const legacyQuestions = await all(db, `SELECT id, category, locale, question_type, difficulty,
        prompt, choices_json, answer, accepted_json, explanation, active
        FROM quiz_bonus_questions`);
    for (const question of legacyQuestions) {
        if (!String(question.prompt || '').trim()) continue;
        await run(db, `INSERT INTO quiz_questions
            (id, question_hash, source, category, locale, question_type, difficulty, prompt, choices_json,
             answer, accepted_json, explanation, is_active)
            VALUES ($1, $2, 'legacy', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            ON CONFLICT (question_hash) DO NOTHING`,
        [question.id, questionHash(question.prompt), question.category, question.locale, question.question_type,
            question.difficulty, question.prompt, question.choices_json || '[]', question.answer,
            question.accepted_json || '[]', question.explanation || '', Boolean(Number(question.active))]);
    }
    await get(db, `SELECT setval(pg_get_serial_sequence('quiz_questions', 'id'),
        GREATEST(
            COALESCE((SELECT MAX(id) FROM quiz_questions), 1),
            COALESCE((SELECT MAX(id) FROM quiz_bonus_questions), 1)
        ),
        (SELECT COUNT(*) FROM quiz_questions) + (SELECT COUNT(*) FROM quiz_bonus_questions) > 0)`);
    const count = await get(db, 'SELECT COUNT(*) AS count FROM quiz_questions');
    if (!Number(count && count.count)) {
        for (const question of SEED_QUESTIONS) {
            await run(db, `INSERT INTO quiz_questions
                (question_hash, source, category, locale, question_type, difficulty, prompt, choices_json,
                 answer, accepted_json, explanation)
                VALUES ($1, 'seed', $2, $3, $4, $5, $6, $7, $8, $9, $10)
                ON CONFLICT (question_hash) DO NOTHING`,
            [questionHash(question[4]), question[0], question[1], question[2], question[3], question[4],
                JSON.stringify(question[5]), question[6], '[]', question[7]]);
        }
    }
}

function getToken(req) {
    return (req.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
}

function verifyAppUser(req, res) {
    return new Promise(resolve => {
        authToken.verify(getToken(req), (claims, error) => {
            const userId = Number(claims && claims.uid);
            if (error || !Number.isSafeInteger(userId) || userId <= 0 || !claims || claims.scope !== 'app') {
                res.status(401).json({ success: false, message: error || 'Sign in to play the Quiz Bonus' });
                return resolve(null);
            }
            resolve(userId);
        });
    });
}

function verifyRoot(req, res, write = false) {
    const cookie = (req.headers.cookie || '').split(';').map(part => part.trim())
        .find(part => part.startsWith('root_admin_session='));
    if (!cookie) {
        res.status(401).json({ success: false, message: 'Admin sign-in required' });
        return Promise.resolve(null);
    }
    let token;
    try {
        token = decodeURIComponent(cookie.slice('root_admin_session='.length));
    } catch (error) {
        res.status(401).json({ success: false, message: 'Invalid admin session' });
        return Promise.resolve(null);
    }
    return new Promise(resolve => {
        authToken.verify(token, (claims, error) => {
            const roles = write ? WRITE_ROLES : READ_ROLES;
            if (error || !claims || claims.scope !== 'root-admin' || !roles.has(claims.role)) {
                res.status(error ? 401 : 403).json({
                    success: false,
                    message: error || (write ? 'You do not have permission to manage Quiz Bonus' : 'Admin sign-in required')
                });
                return resolve(null);
            }
            resolve(claims);
        });
    });
}

function addisDateAndMinute(date = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(date);
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return {
        date: `${values.year}-${values.month}-${values.day}`,
        minute: Number(values.hour) * 60 + Number(values.minute)
    };
}

function normalizePeriod(value) {
    const period = String(value || 'none').trim().toLowerCase();
    return ['none', 'daily', 'weekly', 'monthly'].includes(period) ? period : 'none';
}

function getPeriodStartIso(period) {
    const now = new Date();
    const addisTime = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
    }).formatToParts(now);
    const values = Object.fromEntries(addisTime.map(part => [part.type, part.value]));
    const [year, month, day] = [values.year, values.month, values.day].map(Number);
    const midnight = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
    const start = new Date(midnight.getTime() - 3 * 60 * 60 * 1000);
    if (period === 'daily') return start.toISOString();
    if (period === 'weekly') {
        const weekStart = new Date(start.getTime() - 6 * 24 * 60 * 60 * 1000);
        return weekStart.toISOString();
    }
    if (period === 'monthly') {
        const monthStart = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
        return new Date(monthStart.getTime() - 3 * 60 * 60 * 1000).toISOString();
    }
    return null;
}

async function getUserPlayEligibility(db, userId, settings) {
    const minPeriod = normalizePeriod(settings.min_deposit_period);
    const activePeriod = normalizePeriod(settings.active_user_period);
    const reasons = [];

    if (minPeriod !== 'none' && Number(settings.min_deposit_amount) > 0) {
        const startAt = getPeriodStartIso(minPeriod);
        const total = await get(db, `SELECT COALESCE(SUM(CASE WHEN LOWER(TRIM(COALESCE(transaction_type, ''))) = 'deposit' AND LOWER(TRIM(COALESCE(status, ''))) = 'completed' THEN amount ELSE 0 END), 0) AS amount
            FROM transactions
            WHERE user_id = $1 AND created_at::timestamptz >= $2::timestamptz`, [userId, startAt]);
        if (Number(total && total.amount) < Number(settings.min_deposit_amount)) {
            reasons.push(`Minimum deposit is ${Number(settings.min_deposit_amount).toFixed(2)} ETB in the current ${minPeriod} period.`);
        }
    }

    if (activePeriod !== 'none') {
        const columns = await all(db, `SELECT column_name AS name
            FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'users'`);
        const hasLastLogin = columns.some(column => column.name === 'last_login');
        if (!hasLastLogin) {
            reasons.push(`You must have been active in the last ${activePeriod} period.`);
        } else {
            const user = await get(db, 'SELECT last_login FROM users WHERE id = $1', [userId]);
            const lastLogin = user && user.last_login ? new Date(user.last_login).getTime() : 0;
            const cutoff = getPeriodStartIso(activePeriod);
            if (!user || !user.last_login || !cutoff || lastLogin < new Date(cutoff).getTime()) {
                reasons.push(`You must have been active in the last ${activePeriod} period.`);
            }
        }
    }

    return {
        can_play: reasons.length === 0,
        reasons
    };
}

function eventState(settings, now = new Date()) {
    const local = addisDateAndMinute(now);
    const startMinute = Number(settings.daily_start.slice(0, 2)) * 60 + Number(settings.daily_start.slice(3, 5));
    const endMinute = Number(settings.daily_end.slice(0, 2)) * 60 + Number(settings.daily_end.slice(3, 5));
    let status = 'disabled';
    let nextAt = null;
    let closesAt = null;
    const nonStopEnabled = Number(settings.non_stop_enabled) === 1;
    if (Number(settings.enabled) && nonStopEnabled) {
        status = 'active';
    } else if (Number(settings.enabled)) {
        if (local.date < settings.start_date) {
            status = 'upcoming';
            nextAt = `${settings.start_date}T${settings.daily_start}:00+03:00`;
        } else if (local.date > settings.end_date) {
            status = 'ended';
        } else if (local.minute >= startMinute && local.minute <= endMinute) {
            status = 'active';
            const closes = new Date(`${local.date}T${settings.daily_end}:00+03:00`);
            closes.setUTCMinutes(closes.getUTCMinutes() + 1);
            const closesLocal = new Date(closes.getTime() + 3 * 60 * 60 * 1000);
            closesAt = `${closesLocal.toISOString().slice(0, 16)}:00+03:00`;
        } else if (local.minute < startMinute) {
            status = 'upcoming';
            nextAt = `${local.date}T${settings.daily_start}:00+03:00`;
        } else if (local.date < settings.end_date) {
            status = 'upcoming';
            const nextDate = new Date(`${local.date}T00:00:00+03:00`);
            nextDate.setUTCDate(nextDate.getUTCDate() + 1);
            const nextLocal = addisDateAndMinute(nextDate);
            nextAt = `${nextLocal.date}T${settings.daily_start}:00+03:00`;
        } else {
            status = 'ended';
        }
    }
    return {
        status,
        next_at: nextAt,
        closes_at: closesAt,
        non_stop_enabled: nonStopEnabled,
        event_key: nonStopEnabled ? 'nonstop' :
            settings.schedule_mode === 'daily' ? local.date : `${settings.start_date}_${settings.end_date}`
    };
}

function parseChoices(value) {
    try {
        const parsed = JSON.parse(value || '[]');
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        return [];
    }
}

function publicQuestion(question, questionNumber, questionCount) {
    return {
        id: question.id,
        category: question.category,
        locale: question.locale,
        type: question.question_type,
        difficulty: question.difficulty,
        prompt: question.prompt,
        choices: parseChoices(question.choices_json),
        number: questionNumber,
        total: questionCount
    };
}

function normalizeText(value) {
    return String(value == null ? '' : value).normalize('NFC').trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function answerMatches(question, value) {
    const submitted = normalizeText(value);
    let accepted = [];
    try {
        accepted = JSON.parse(question.accepted_json || '[]');
    } catch (error) {
        accepted = [];
    }
    return [question.answer, ...accepted].some(answer => normalizeText(answer) === submitted);
}

function validateSettings(input) {
    const hasShowPlayBar = input && Object.prototype.hasOwnProperty.call(input, 'show_play_bar');
    if (hasShowPlayBar && ![true, false, 0, 1].includes(input.show_play_bar)) {
        return { error: 'Show Quiz Bonus bar must be enabled or disabled' };
    }
    const minDepositPeriod = normalizePeriod(input && input.min_deposit_period);
    const activeUserPeriod = normalizePeriod(input && input.active_user_period);
    const minDepositAmount = input && input.min_deposit_amount != null ? Number(input.min_deposit_amount) : 0;
    const settings = {
        enabled: input && input.enabled ? 1 : 0,
        show_play_bar: hasShowPlayBar ? (input.show_play_bar === true || input.show_play_bar === 1 ? 1 : 0) : null,
        non_stop_enabled: input && input.non_stop_enabled ? 1 : 0,
        schedule_mode: String(input && input.schedule_mode || ''),
        start_date: String(input && input.start_date || ''),
        end_date: String(input && input.end_date || ''),
        daily_start: String(input && input.daily_start || ''),
        daily_end: String(input && input.daily_end || ''),
        question_count: Number(input && input.question_count),
        answer_seconds: Number(input && input.answer_seconds),
        difficulty: String(input && input.difficulty || ''),
        prize_amount: Number(input && input.prize_amount),
        world_percent: Number(input && input.world_percent),
        min_deposit_period: minDepositPeriod,
        min_deposit_amount: minDepositAmount,
        active_user_period: activeUserPeriod
    };
    if (!['daily', 'date_range'].includes(settings.schedule_mode)) return { error: 'Choose a valid event schedule' };
    const validDate = value => {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        const parsed = new Date(`${value}T00:00:00.000Z`);
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    };
    if (!validDate(settings.start_date) || !validDate(settings.end_date) ||
        settings.end_date < settings.start_date) return { error: 'Choose a valid start and end date' };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.daily_start) ||
        !/^([01]\d|2[0-3]):[0-5]\d$/.test(settings.daily_end) ||
        settings.daily_end <= settings.daily_start) return { error: 'The daily closing time must be after the opening time' };
    if (!Number.isInteger(settings.question_count) || settings.question_count < 1 || settings.question_count > 45) {
        return { error: 'Questions per play must be between 1 and 45' };
    }
    if (!Number.isInteger(settings.answer_seconds) || settings.answer_seconds < 5 || settings.answer_seconds > 300) {
        return { error: 'Answer timer must be between 5 and 300 seconds' };
    }
    if (!['easy', 'medium', 'hard', 'mixed'].includes(settings.difficulty)) return { error: 'Choose a valid difficulty' };
    if (!Number.isFinite(settings.prize_amount) || settings.prize_amount < 0 || settings.prize_amount > 1000000) {
        return { error: 'Prize amount must be between 0 and 1,000,000 ETB' };
    }
    if (!Number.isInteger(settings.world_percent) || settings.world_percent < 0 || settings.world_percent > 100) {
        return { error: 'World question percentage must be between 0 and 100' };
    }
    if ((!Number.isFinite(settings.min_deposit_amount) && settings.min_deposit_period !== 'none') ||
        settings.min_deposit_amount < 0 || settings.min_deposit_amount > 1000000) {
        return { error: 'Minimum deposit amount must be between 0 and 1,000,000 ETB' };
    }
    if (!['none', 'daily', 'weekly', 'monthly'].includes(settings.min_deposit_period)) return { error: 'Choose a valid minimum deposit period' };
    if (!['none', 'daily', 'weekly', 'monthly'].includes(settings.active_user_period)) return { error: 'Choose a valid active user period' };
    return { settings };
}

function normalizeQuestion(input) {
    const question = {
        category: String(input && input.category || ''),
        locale: String(input && input.locale || ''),
        question_type: String(input && input.question_type || ''),
        difficulty: String(input && input.difficulty || ''),
        prompt: String(input && input.prompt || '').trim().slice(0, 1000),
        choices: Array.isArray(input && input.choices) ? input.choices.map(item => String(item).trim().slice(0, 200)).filter(Boolean).slice(0, 8) : [],
        answer: String(input && input.answer || '').trim().slice(0, 200),
        accepted: Array.isArray(input && input.accepted) ? input.accepted.map(item => String(item).trim().slice(0, 200)).filter(Boolean).slice(0, 10) : [],
        explanation: String(input && input.explanation || '').trim().slice(0, 1000),
        active: input && input.active === false ? 0 : 1
    };
    if (!['ethiopia', 'world'].includes(question.category)) return { error: 'Choose Ethiopia or World for question category' };
    if ((question.category === 'ethiopia' && question.locale !== 'am') ||
        (question.category === 'world' && question.locale !== 'en')) {
        return { error: 'Ethiopian questions use Amharic and World questions use English' };
    }
    if (!['choice', 'true_false', 'fill_blank', 'spelling', 'matching'].includes(question.question_type)) {
        return { error: 'Choose a valid question style' };
    }
    if (!['easy', 'medium', 'hard'].includes(question.difficulty)) return { error: 'Choose an easy, medium, or hard difficulty' };
    if (!question.prompt || !question.answer) return { error: 'Question and correct answer are required' };
    if (['choice', 'true_false', 'matching'].includes(question.question_type) &&
        (question.choices.length < 2 || !question.choices.some(choice => normalizeText(choice) === normalizeText(question.answer)))) {
        return { error: 'Choice, true/false, and matching questions need at least two options including the correct answer' };
    }
    return { question };
}

function questionHash(prompt) {
    return crypto.createHash('sha256').update(normalizeText(prompt)).digest('hex');
}

function boundedIntegerSetting(name, fallback, minimum, maximum) {
    const value = Number(process.env[name]);
    return Number.isFinite(value)
        ? Math.max(minimum, Math.min(maximum, Math.floor(value)))
        : fallback;
}

async function readLimitedQuestionResponse(response) {
    if (!response.body || typeof response.body.getReader !== 'function') {
        throw new Error('Question refill response body is unavailable');
    }
    const reader = response.body.getReader();
    const chunks = [];
    let totalBytes = 0;
    try {
        while (true) {
            const chunk = await reader.read();
            if (chunk.done) break;
            totalBytes += chunk.value.byteLength;
            if (totalBytes > MAX_QUESTION_REFILL_RESPONSE_BYTES) {
                await reader.cancel();
                throw new Error('Question refill response exceeded the size limit');
            }
            chunks.push(Buffer.from(chunk.value));
        }
    } finally {
        reader.releaseLock();
    }
    return Buffer.concat(chunks, totalBytes).toString('utf8');
}

function validateGeneratedQuestions(payload, maximum) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        Object.keys(payload).length !== 1 || !Array.isArray(payload.questions) ||
        payload.questions.length < 1 || payload.questions.length > maximum) {
        throw new Error('Refill response must contain only a bounded questions array');
    }

    const allowedKeys = new Set([
        'category', 'locale', 'question_type', 'difficulty', 'prompt',
        'choices', 'answer', 'accepted', 'explanation'
    ]);
    const requiredKeys = [
        'category', 'locale', 'question_type', 'difficulty', 'prompt', 'choices', 'answer'
    ];
    const seenHashes = new Set();
    return payload.questions.map((input, index) => {
        if (!input || typeof input !== 'object' || Array.isArray(input) ||
            Object.keys(input).some(key => !allowedKeys.has(key)) ||
            requiredKeys.some(key => !Object.prototype.hasOwnProperty.call(input, key))) {
            throw new Error(`Question ${index + 1} has an invalid shape`);
        }
        if (typeof input.prompt !== 'string' || input.prompt.trim().length > 1000 ||
            typeof input.answer !== 'string' || input.answer.trim().length > 200 ||
            !Array.isArray(input.choices) || input.choices.length > 8 ||
            input.choices.some(choice => typeof choice !== 'string' || choice.trim().length > 200) ||
            (input.accepted != null && (!Array.isArray(input.accepted) ||
                input.accepted.length > 10 ||
                input.accepted.some(answer => typeof answer !== 'string' || answer.trim().length > 200))) ||
            (input.explanation != null &&
                (typeof input.explanation !== 'string' || input.explanation.trim().length > 1000))) {
            throw new Error(`Question ${index + 1} has invalid field types or lengths`);
        }

        const normalized = normalizeQuestion(input);
        if (normalized.error) throw new Error(`Question ${index + 1} failed quiz validation`);
        const hash = questionHash(normalized.question.prompt);
        if (seenHashes.has(hash)) throw new Error(`Question ${index + 1} duplicates another question in the response`);
        seenHashes.add(hash);
        return { ...normalized.question, hash };
    });
}

async function refillQuestionPool(db, { force = false, schemaReady = false } = {}) {
    if (questionRefillPromise) {
        const runningRefill = questionRefillPromise;
        const result = await runningRefill;
        if (!force || result.attempted || result.reason === 'not_configured') return result;
        return refillQuestionPool(db, { force, schemaReady });
    }

    questionRefillPromise = (async () => {
        let client;
        try {
            let questionDB = db;
            if (!questionDB) {
                client = await pool.connect();
                questionDB = getDB(client);
            }
            if (!schemaReady) await ensureSchema(questionDB);

            const endpoint = String(process.env.QUIZ_QUESTION_REFILL_URL || '').trim();
            const activeCount = Number((await get(questionDB,
                'SELECT COUNT(*) AS count FROM quiz_questions WHERE is_active = TRUE')).count) || 0;
            if (!endpoint) return { attempted: false, reason: 'not_configured', inserted: 0, active_count: activeCount };
            let endpointUrl;
            try {
                endpointUrl = new URL(endpoint);
                if (endpointUrl.protocol !== 'https:' || endpointUrl.username || endpointUrl.password) {
                    throw new Error('Configured endpoint must use HTTPS without embedded credentials');
                }
            } catch (error) {
                console.warn('[Quiz Bonus] Question refill failed; keeping existing questions:', error.message);
                return { attempted: true, inserted: 0, active_count: activeCount, source_error: true };
            }

            const threshold = boundedIntegerSetting('QUIZ_QUESTION_REFILL_THRESHOLD', 25, 1, 10000);
            const target = Math.max(threshold + 1,
                boundedIntegerSetting('QUIZ_QUESTION_REFILL_TARGET', 50, 1, 10000));
            if (!force && activeCount >= threshold) {
                return { attempted: false, inserted: 0, active_count: activeCount };
            }

            const requestedCount = Math.max(1, Math.min(100,
                target - activeCount || boundedIntegerSetting('QUIZ_QUESTION_REFILL_BATCH', 25, 1, 100)));
            const controller = new AbortController();
            const timeout = setTimeout(() => controller.abort(), QUESTION_REFILL_TIMEOUT_MS);
            let questions;
            try {
                const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };
                if (process.env.QUIZ_QUESTION_REFILL_API_KEY) {
                    headers.Authorization = `Bearer ${process.env.QUIZ_QUESTION_REFILL_API_KEY}`;
                }
                const response = await fetch(endpointUrl, {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                        count: requestedCount,
                        categories: ['ethiopia', 'world'],
                        difficulties: ['easy', 'medium', 'hard'],
                        response_format: 'json'
                    }),
                    signal: controller.signal
                });
                if (!response.ok) throw new Error(`Question refill endpoint returned HTTP ${response.status}`);
                const responseText = await readLimitedQuestionResponse(response);
                let payload;
                try {
                    payload = JSON.parse(responseText);
                } catch (error) {
                    throw new Error('Question refill response was not valid JSON');
                }
                questions = validateGeneratedQuestions(payload, requestedCount);
            } catch (error) {
                console.warn('[Quiz Bonus] Question refill failed; keeping existing questions:', error.message);
                return { attempted: true, inserted: 0, active_count: activeCount, source_error: true };
            } finally {
                clearTimeout(timeout);
            }

            let inserted = 0;
            for (const question of questions) {
                const result = await run(questionDB, `INSERT INTO quiz_questions
                    (question_hash, source, category, locale, question_type, difficulty, prompt, choices_json,
                     answer, accepted_json, explanation)
                    VALUES ($1, 'external', $2, $3, $4, $5, $6, $7, $8, $9, $10)
                    ON CONFLICT (question_hash) DO NOTHING RETURNING id`,
                [question.hash, question.category, question.locale, question.question_type, question.difficulty,
                    question.prompt, JSON.stringify(question.choices), question.answer,
                    JSON.stringify(question.accepted), question.explanation]);
                inserted += result.changes;
            }
            const updatedCount = Number((await get(questionDB,
                'SELECT COUNT(*) AS count FROM quiz_questions WHERE is_active = TRUE')).count) || 0;
            return { attempted: true, inserted, active_count: updatedCount };
        } finally {
            if (client) client.release();
        }
    })();

    try {
        return await questionRefillPromise;
    } finally {
        questionRefillPromise = null;
    }
}

function queueQuestionPoolRefill() {
    if (!process.env.QUIZ_QUESTION_REFILL_URL || questionRefillPromise || questionRefillQueued ||
        Date.now() - lastQuestionRefillCheckAt < QUESTION_REFILL_CHECK_INTERVAL_MS) return;
    lastQuestionRefillCheckAt = Date.now();
    questionRefillQueued = true;
    setImmediate(() => {
        questionRefillQueued = false;
        refillQuestionPool(null, { schemaReady: true }).catch(error => {
            console.error('[Quiz Bonus] Could not check the question pool for refill:', error.message);
        });
    });
}

const refillScheduleMinutes = boundedIntegerSetting(
    'QUIZ_QUESTION_REFILL_SCHEDULE_MINUTES',
    0,
    0,
    24 * 60
);
if (process.env.QUIZ_QUESTION_REFILL_URL && refillScheduleMinutes > 0) {
    const refillTimer = setInterval(() => {
        refillQuestionPool().catch(error => {
            console.error('[Quiz Bonus] Scheduled question refill failed:', error.message);
        });
    }, refillScheduleMinutes * 60 * 1000);
    if (typeof refillTimer.unref === 'function') refillTimer.unref();
}

async function withDB(res, operation) {
    let client;
    try {
        client = await pool.connect();
        const db = getDB(client);
        await ensureSchema(db);
        await operation(db);
    } catch (error) {
        console.error('Quiz Bonus request failed:', error.message);
        if (!res.headersSent) res.status(500).json({ success: false, message: 'Quiz Bonus request failed' });
    } finally {
        if (client) client.release();
    }
}

router.get('/admin/settings', async (req, res) => {
    if (!await verifyRoot(req, res)) return;
    await withDB(res, async db => {
        const settings = await get(db, 'SELECT * FROM quiz_bonus_settings WHERE id = 1');
        const counts = await all(db, `SELECT category, difficulty, COUNT(*) AS count
            FROM quiz_questions WHERE is_active = TRUE GROUP BY category, difficulty`);
        res.json({ success: true, settings, question_counts: counts });
    });
});

router.put('/admin/settings', async (req, res) => {
    if (!await verifyRoot(req, res, true)) return;
    const normalized = validateSettings(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    await withDB(res, async db => {
        const item = normalized.settings;
        await run(db, `UPDATE quiz_bonus_settings SET enabled = $1, non_stop_enabled = $2, schedule_mode = $3,
            start_date = $4, end_date = $5, daily_start = $6, daily_end = $7, question_count = $8, answer_seconds = $9,
            difficulty = $10, prize_amount = $11, world_percent = $12, min_deposit_period = $13, min_deposit_amount = $14,
            active_user_period = $15, show_play_bar = COALESCE($16, show_play_bar),
            updated_at = CURRENT_TIMESTAMP
            WHERE id = 1`,
        [item.enabled, item.non_stop_enabled, item.schedule_mode, item.start_date, item.end_date, item.daily_start,
            item.daily_end, item.question_count, item.answer_seconds, item.difficulty, item.prize_amount,
            item.world_percent, item.min_deposit_period, item.min_deposit_amount, item.active_user_period,
            item.show_play_bar]);
        res.json({ success: true, settings: await get(db, 'SELECT * FROM quiz_bonus_settings WHERE id = 1') });
    });
});

router.get('/admin/questions', async (req, res) => {
    if (!await verifyRoot(req, res)) return;
    await withDB(res, async db => {
        const questions = await all(db, `SELECT id, question_hash, source, category, locale,
            question_type, difficulty, prompt, choices_json, answer, accepted_json, explanation,
            is_active, used_count
            FROM quiz_questions ORDER BY category, id DESC`);
        res.json({ success: true, questions: questions.map(question => ({
            ...question,
            active: question.is_active ? 1 : 0,
            choices: parseChoices(question.choices_json),
            accepted: parseChoices(question.accepted_json)
        })) });
    });
});

router.post('/admin/questions', async (req, res) => {
    if (!await verifyRoot(req, res, true)) return;
    const normalized = normalizeQuestion(req.body);
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    await withDB(res, async db => {
        const q = normalized.question;
        const result = await run(db, `INSERT INTO quiz_questions
            (question_hash, source, category, locale, question_type, difficulty, prompt, choices_json,
             answer, accepted_json, explanation, is_active)
            VALUES ($1, 'admin', $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
            ON CONFLICT (question_hash) DO UPDATE SET
                source = 'admin',
                category = EXCLUDED.category,
                locale = EXCLUDED.locale,
                question_type = EXCLUDED.question_type,
                difficulty = EXCLUDED.difficulty,
                prompt = EXCLUDED.prompt,
                choices_json = EXCLUDED.choices_json,
                answer = EXCLUDED.answer,
                accepted_json = EXCLUDED.accepted_json,
                explanation = EXCLUDED.explanation,
                is_active = EXCLUDED.is_active
            RETURNING id`,
        [questionHash(q.prompt), q.category, q.locale, q.question_type, q.difficulty, q.prompt,
            JSON.stringify(q.choices), q.answer, JSON.stringify(q.accepted), q.explanation, Boolean(q.active)]);
        res.status(201).json({ success: true, id: result.lastID });
    });
});

router.post('/admin/questions/refill', async (req, res) => {
    if (!await verifyRoot(req, res, true)) return;
    await withDB(res, async db => {
        const result = await refillQuestionPool(db, { force: true, schemaReady: true });
        if (result.reason === 'not_configured') {
            return res.status(503).json({
                success: false,
                message: 'Question refill endpoint is not configured',
                active_count: result.active_count || 0
            });
        }
        if (result.source_error) {
            return res.status(502).json({
                success: false,
                message: 'Question source is unavailable or returned invalid data; existing questions were kept',
                active_count: result.active_count
            });
        }
        res.json({
            success: true,
            inserted: result.inserted,
            active_count: result.active_count
        });
    });
});

router.put('/admin/questions/:id', async (req, res) => {
    if (!await verifyRoot(req, res, true)) return;
    const id = Number(req.params.id);
    const normalized = normalizeQuestion(req.body);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid question ID' });
    if (normalized.error) return res.status(400).json({ success: false, message: normalized.error });
    await withDB(res, async db => {
        const q = normalized.question;
        let result;
        try {
            result = await run(db, `UPDATE quiz_questions SET question_hash = $1, category = $2, locale = $3,
                question_type = $4, difficulty = $5, prompt = $6, choices_json = $7, answer = $8,
                accepted_json = $9, explanation = $10, is_active = $11
                WHERE id = $12`,
            [questionHash(q.prompt), q.category, q.locale, q.question_type, q.difficulty, q.prompt,
                JSON.stringify(q.choices), q.answer, JSON.stringify(q.accepted), q.explanation,
                Boolean(q.active), id]);
        } catch (error) {
            if (error.code === '23505') return res.status(409).json({
                success: false,
                message: 'A question with the same prompt already exists'
            });
            throw error;
        }
        if (!result.changes) return res.status(404).json({ success: false, message: 'Question not found' });
        res.json({ success: true });
    });
});

router.delete('/admin/questions/:id', async (req, res) => {
    if (!await verifyRoot(req, res, true)) return;
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id <= 0) return res.status(400).json({ success: false, message: 'Invalid question ID' });
    await withDB(res, async db => {
        const result = await run(db, 'UPDATE quiz_questions SET is_active = FALSE WHERE id = $1', [id]);
        if (!result.changes) return res.status(404).json({ success: false, message: 'Question not found' });
        res.json({ success: true });
    });
});

router.get('/event', async (req, res) => {
    await withDB(res, async db => {
        const settings = await get(db, 'SELECT * FROM quiz_bonus_settings WHERE id = 1');
        const state = eventState(settings);
        let attempt = null;
        let eligibility = { can_play: true, reasons: [] };
        const token = getToken(req);
        if (token) {
            await new Promise(resolve => authToken.verify(token, async (claims, error) => {
                const userId = Number(claims && claims.uid);
                if (!error && claims && claims.scope === 'app' && Number.isSafeInteger(userId) && userId > 0) {
                    eligibility = await getUserPlayEligibility(db, userId, settings);
                    const savedAttempt = await get(db, `SELECT id, status, current_index, question_count, correct_count,
                        payout, round_no, calendar_year, question_started_at, timer_seconds, question_ids_json,
                        started_at
                        FROM quiz_bonus_attempts
                        WHERE user_id = $1 AND (event_key = $2 OR status = 'in_progress')
                        ORDER BY CASE WHEN status = 'in_progress' THEN 0 ELSE 1 END, started_at DESC LIMIT 1`,
                    [userId, state.event_key]);
                    if (savedAttempt) {
                        attempt = {
                            id: savedAttempt.id,
                            status: savedAttempt.status,
                            current_index: savedAttempt.current_index,
                            question_count: savedAttempt.question_count,
                            correct_count: savedAttempt.correct_count,
                            payout: savedAttempt.payout,
                            round_no: savedAttempt.round_no,
                            calendar_year: savedAttempt.calendar_year
                        };
                    }
                }
                resolve();
            }));
        }
        res.json({
            success: true,
            event: {
                status: state.status,
                next_at: state.next_at,
                closes_at: state.closes_at,
                event_key: state.event_key,
                non_stop_enabled: state.non_stop_enabled,
                show_play_bar: Number(settings.show_play_bar) !== 0,
                question_count: settings.question_count,
                answer_seconds: settings.answer_seconds,
                prize_amount: settings.prize_amount,
                difficulty: settings.difficulty,
                eligibility
            },
            attempt,
            eligibility
        });
    });
});

async function loadCurrentQuestion(db, attempt) {
    const ids = JSON.parse(attempt.question_ids_json);
    if (attempt.status !== 'in_progress' || attempt.current_index >= ids.length) return null;
    const question = await get(db, 'SELECT * FROM quiz_questions WHERE id = $1', [ids[attempt.current_index]]);
    if (!question) return null;
    const startedAt = new Date(attempt.question_started_at || attempt.started_at).getTime();
    const elapsed = Math.max(0, Math.floor((Date.now() - startedAt) / 1000));
    return {
        ...publicQuestion(question, attempt.current_index + 1, attempt.question_count),
        timer_seconds: Number(attempt.timer_seconds),
        remaining_seconds: Math.max(0, Number(attempt.timer_seconds) - elapsed)
    };
}

router.post('/start', async (req, res) => {
    const userId = await verifyAppUser(req, res);
    if (!userId) return;
    await withDB(res, async db => {
        queueQuestionPoolRefill();
        let transactionStarted = false;
        try {
            await run(db, 'BEGIN');
            transactionStarted = true;
            const settings = await get(db, 'SELECT * FROM quiz_bonus_settings WHERE id = 1');
            const eligibility = await getUserPlayEligibility(db, userId, settings);
            if (!eligibility.can_play) {
                throw Object.assign(new Error(eligibility.reasons[0] || 'You do not meet the Quiz Bonus entry requirements.'), { status: 403 });
            }
            const state = eventState(settings);
            let attempt = await get(db, `SELECT * FROM quiz_bonus_attempts
                WHERE user_id = $1 AND (event_key = $2 OR status = 'in_progress')
                ORDER BY CASE WHEN status = 'in_progress' THEN 0 ELSE 1 END, started_at DESC LIMIT 1`,
            [userId, state.event_key]);
            if (!attempt) {
                if (state.status !== 'active') throw Object.assign(new Error('Quiz event is not open right now'), { status: 409 });
                const calendarYear = Number(addisDateAndMinute().date.slice(0, 4));
                await run(db, `INSERT INTO quiz_bonus_player_rounds
                    (user_id, calendar_year, round_no) VALUES ($1, $2, 1) ON CONFLICT DO NOTHING`, [userId, calendarYear]);
                let playerRound = await get(db, `SELECT round_no FROM quiz_bonus_player_rounds
                    WHERE user_id = $1 AND calendar_year = $2`, [userId, calendarYear]);
                const worldCount = Math.round(settings.question_count * settings.world_percent / 100);
                const ethiopiaCount = settings.question_count - worldCount;
                const loadUniqueBank = async () => {
                    const bank = await all(db, `SELECT id, category, difficulty, prompt FROM quiz_questions
                        WHERE is_active = TRUE ORDER BY RANDOM()`);
                    const uniqueBank = [];
                    const promptKeys = new Set();
                    for (const question of bank) {
                        question.prompt_key = normalizeText(question.prompt);
                        if (promptKeys.has(question.prompt_key)) continue;
                        promptKeys.add(question.prompt_key);
                        uniqueBank.push(question);
                    }
                    return uniqueBank;
                };
                let allUniqueBank = await loadUniqueBank();
                if (allUniqueBank.length < settings.question_count) {
                    await refillQuestionPool(null, { force: true, schemaReady: true });
                    allUniqueBank = await loadUniqueBank();
                }
                const uniqueBank = settings.difficulty === 'mixed'
                    ? allUniqueBank
                    : allUniqueBank.filter(question => question.difficulty === settings.difficulty);
                const questionPool = await all(db, `SELECT prompt_key FROM quiz_bonus_question_history
                    WHERE user_id = $1 AND calendar_year = $2 AND round_no = $3`,
                [userId, calendarYear, playerRound.round_no]);
                let seenKeys = new Set(questionPool.map(item => item.prompt_key));
                let unseenBank = uniqueBank.filter(question => !seenKeys.has(question.prompt_key));
                if (unseenBank.length < settings.question_count) {
                    unseenBank = allUniqueBank.filter(question => !seenKeys.has(question.prompt_key));
                    if (unseenBank.length < settings.question_count && allUniqueBank.length < settings.question_count) {
                        throw Object.assign(new Error('There are not enough unique active questions for this quiz. Please add more questions or reduce the question count.'), { status: 409 });
                    }
                    if (unseenBank.length < settings.question_count) {
                        playerRound = { round_no: Number(playerRound.round_no) + 1 };
                        await run(db, `UPDATE quiz_bonus_player_rounds SET round_no = $1, updated_at = CURRENT_TIMESTAMP
                            WHERE user_id = $2 AND calendar_year = $3`, [playerRound.round_no, userId, calendarYear]);
                        await run(db, `DELETE FROM quiz_bonus_question_history
                            WHERE user_id = $1 AND calendar_year = $2`, [userId, calendarYear]);
                        seenKeys = new Set();
                        unseenBank = settings.difficulty === 'mixed'
                            ? allUniqueBank
                            : uniqueBank.length >= settings.question_count ? uniqueBank : allUniqueBank;
                    }
                }
                const ethiopiaQuestions = unseenBank.filter(question => question.category === 'ethiopia');
                const worldQuestions = unseenBank.filter(question => question.category === 'world');
                const selected = ethiopiaQuestions.slice(0, ethiopiaCount).concat(worldQuestions.slice(0, worldCount));
                const selectedKeys = new Set(selected.map(question => question.prompt_key));
                const remainingQuestions = unseenBank.filter(question => !selectedKeys.has(question.prompt_key));
                selected.push(...remainingQuestions.slice(0, settings.question_count - selected.length));
                if (selected.length < settings.question_count) {
                    throw Object.assign(new Error('There are not enough active questions for this quiz. Please try again later.'), { status: 409 });
                }
                for (let index = selected.length - 1; index > 0; index--) {
                    const swap = crypto.randomInt(index + 1);
                    [selected[index], selected[swap]] = [selected[swap], selected[index]];
                }
                const id = crypto.randomUUID();
                const attemptEventKey = settings.non_stop_enabled
                    ? `${state.event_key}:${id}`
                    : state.event_key;
                const questionStartedAt = new Date().toISOString();
                await run(db, `INSERT INTO quiz_bonus_attempts
                    (id, user_id, event_key, question_ids_json, question_count, prize_amount,
                     calendar_year, round_no, question_started_at, timer_seconds, started_at)
                    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
                [id, userId, attemptEventKey, JSON.stringify(selected.map(item => item.id)),
                    selected.length, settings.prize_amount, calendarYear, playerRound.round_no,
                    questionStartedAt, settings.answer_seconds, new Date().toISOString()]);
                for (const question of selected) {
                    await run(db, `INSERT INTO quiz_bonus_question_history
                        (user_id, calendar_year, round_no, prompt_key, question_id, assigned_at)
                        VALUES ($1, $2, $3, $4, $5, $6)`,
                    [userId, calendarYear, playerRound.round_no, question.prompt_key, question.id, questionStartedAt]);
                    await run(db, 'UPDATE quiz_questions SET used_count = used_count + 1 WHERE id = $1', [question.id]);
                }
                attempt = await get(db, 'SELECT * FROM quiz_bonus_attempts WHERE id = $1', [id]);
            }
            await run(db, 'COMMIT');
            transactionStarted = false;
            res.json({ success: true, attempt: {
                id: attempt.id,
                status: attempt.status,
                current_index: attempt.current_index,
                question_count: attempt.question_count,
                correct_count: attempt.correct_count,
                round_no: attempt.round_no,
                question: await loadCurrentQuestion(db, attempt)
            } });
        } catch (error) {
            if (transactionStarted) {
                try { await run(db, 'ROLLBACK'); } catch (rollbackError) {
                    console.error('Could not roll back Quiz Bonus start:', rollbackError.message);
                }
            }
            if (!error.status) console.error('Could not start Quiz Bonus:', error.message);
            res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not start the quiz'
            });
        }
    });
});

router.get('/attempt/:id/current', async (req, res) => {
    const userId = await verifyAppUser(req, res);
    if (!userId) return;
    await withDB(res, async db => {
        let attempt = await get(db, 'SELECT * FROM quiz_bonus_attempts WHERE id = $1 AND user_id = $2',
            [String(req.params.id), userId]);
        if (!attempt) return res.status(404).json({ success: false, message: 'Quiz attempt not found' });
        if (attempt.status === 'in_progress' && !attempt.question_started_at) {
            const startedAt = new Date().toISOString();
            await run(db, 'UPDATE quiz_bonus_attempts SET question_started_at = $1 WHERE id = $2', [startedAt, attempt.id]);
            attempt = { ...attempt, question_started_at: startedAt };
        }
        res.json({ success: true, attempt: {
            id: attempt.id,
            status: attempt.status,
            current_index: attempt.current_index,
            question_count: attempt.question_count,
            correct_count: attempt.correct_count,
            round_no: attempt.round_no,
            payout: attempt.payout,
            question: await loadCurrentQuestion(db, attempt)
        } });
    });
});

router.post('/attempt/:id/answer', async (req, res) => {
    const userId = await verifyAppUser(req, res);
    if (!userId) return;
    const submitted = String(req.body && req.body.answer || '').trim().slice(0, 1000);
    const submittedQuestionId = Number(req.body && req.body.question_id);
    if (!Number.isSafeInteger(submittedQuestionId) || submittedQuestionId <= 0) {
        return res.status(400).json({ success: false, message: 'A valid question ID is required' });
    }
    await withDB(res, async db => {
        let transactionStarted = false;
        try {
            await run(db, 'BEGIN');
            transactionStarted = true;
            let attempt = await get(db, 'SELECT * FROM quiz_bonus_attempts WHERE id = $1 AND user_id = $2',
                [String(req.params.id), userId]);
            if (!attempt) throw Object.assign(new Error('Quiz attempt not found'), { status: 404 });
            if (attempt.status !== 'in_progress') throw Object.assign(new Error('This quiz has already been completed'), { status: 409 });
            const ids = JSON.parse(attempt.question_ids_json);
            const questionId = Number(ids[attempt.current_index]);
            if (submittedQuestionId !== questionId) {
                throw Object.assign(new Error('This question has already been answered or is no longer current'), { status: 409 });
            }
            const question = await get(db, 'SELECT * FROM quiz_questions WHERE id = $1', [questionId]);
            if (!question) throw Object.assign(new Error('Quiz question is no longer available'), { status: 409 });
            const timerStart = new Date(attempt.question_started_at || attempt.started_at).getTime();
            const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timerStart) / 1000));
            const timedOut = elapsedSeconds >= Number(attempt.timer_seconds);
            if (!submitted && !timedOut) {
                throw Object.assign(new Error('Choose an answer before the timer ends'), {
                    status: 409,
                    remainingSeconds: Math.max(0, Number(attempt.timer_seconds) - elapsedSeconds)
                });
            }
            const correct = Boolean(submitted) && !timedOut && answerMatches(question, submitted);
            const correctCount = Number(attempt.correct_count) + (correct ? 1 : 0);
            const nextIndex = Number(attempt.current_index) + 1;
            await run(db, `INSERT INTO quiz_bonus_answers
                (attempt_id, question_id, question_number, answer, is_correct)
                VALUES ($1, $2, $3, $4, $5)`,
            [attempt.id, question.id, nextIndex, submitted, correct ? 1 : 0]);
            const completed = nextIndex >= attempt.question_count;
            let payout = 0;
            let bonusWalletBalance = null;
            if (completed) {
                payout = Math.round((Number(attempt.prize_amount) * correctCount / attempt.question_count + Number.EPSILON) * 100) / 100;
                if (payout > 0) {
                    const player = await get(db, 'SELECT bonus_balance FROM users WHERE id = $1', [userId]);
                    if (!player) throw Object.assign(new Error('Player account was not found'), { status: 404 });
                    const before = Number(player.bonus_balance) || 0;
                    bonusWalletBalance = Math.round((before + payout + Number.EPSILON) * 100) / 100;
                    await run(db, 'UPDATE users SET bonus_balance = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
                        [bonusWalletBalance, userId]);
                    await run(db, `INSERT INTO quiz_bonus_wallet_ledger
                        (attempt_id, user_id, amount, wallet_before, wallet_after, wallet_type)
                        VALUES ($1, $2, $3, $4, $5, 'bonus_balance')`,
                    [attempt.id, userId, payout, before, bonusWalletBalance]);
                }
                await run(db, `UPDATE quiz_bonus_attempts SET current_index = $1, correct_count = $2,
                    status = 'completed', payout = $3, completed_at = $4 WHERE id = $5`,
                [nextIndex, correctCount, payout, new Date().toISOString(), attempt.id]);
            } else {
                await run(db, `UPDATE quiz_bonus_attempts SET current_index = $1, correct_count = $2,
                    question_started_at = NULL WHERE id = $3`, [nextIndex, correctCount, attempt.id]);
            }
            await run(db, 'COMMIT');
            transactionStarted = false;
            res.json({
                success: true,
                correct,
                timed_out: timedOut,
                correct_answer: question.answer,
                explanation: question.explanation,
                completed,
                current_index: nextIndex,
                question_count: attempt.question_count,
                correct_count: correctCount,
                payout,
                bonus_wallet_balance: bonusWalletBalance
            });
        } catch (error) {
            if (transactionStarted) {
                try { await run(db, 'ROLLBACK'); } catch (rollbackError) {
                    console.error('Could not roll back Quiz Bonus answer:', rollbackError.message);
                }
            }
            if (!error.status) console.error('Could not submit Quiz Bonus answer:', error.message);
            res.status(error.status || 500).json({
                success: false,
                message: error.status ? error.message : 'Could not submit your answer'
            });
        }
    });
});

module.exports = router;
