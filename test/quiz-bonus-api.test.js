const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync: Database } = require('node:sqlite');
const express = require('express');
const jwt = require('jsonwebtoken');

test('Quiz Bonus blocks play until deposit and activity requirements are met', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-requirements-'));
    const dbPath = path.join(directory, 'quiz.sqlite');
    const previousDbPath = process.env.DB_PATH;
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    const tokenSecret = crypto.randomBytes(32).toString('hex');
    process.env.DB_PATH = dbPath;
    process.env.FUND_TOKEN_SECRET = tokenSecret;

    const seed = new Database(dbPath);
    seed.exec(`CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        balance REAL NOT NULL DEFAULT 0,
        bonus_balance REAL NOT NULL DEFAULT 0,
        last_login TEXT,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    seed.exec(`CREATE TABLE transactions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        transaction_type TEXT NOT NULL,
        amount REAL NOT NULL,
        balance_before REAL NOT NULL DEFAULT 0,
        balance_after REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'completed',
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    seed.prepare('INSERT INTO users (id, username, balance, bonus_balance, last_login) VALUES (77, ?, 0, 0, ?)')
        .run('eligible-user', new Date(Date.now() - 12 * 60 * 60 * 1000).toISOString());
    seed.close();

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (previousDbPath === undefined) delete process.env.DB_PATH;
        else process.env.DB_PATH = previousDbPath;
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
        fs.rmSync(directory, { recursive: true, force: true });
    });

    delete require.cache[require.resolve('../api-modules/quiz-bonus-api')];
    const quizAPI = require('../api-modules/quiz-bonus-api');
    const app = express();
    app.use('/api/quiz-bonus', quizAPI);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/quiz-bonus`;
    const userToken = jwt.sign({ uid: 77, uname: 'eligible-user', scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const adminToken = jwt.sign({ role: 'admin', scope: 'root-admin' }, tokenSecret, { expiresIn: '10m' });
    const request = async (route, options = {}) => {
        const response = await fetch(`${baseUrl}${route}`, options);
        return { status: response.status, body: await response.json() };
    };
    const adminHeaders = {
        Cookie: `root_admin_session=${adminToken}`,
        'Content-Type': 'application/json'
    };

    const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const dateValues = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
    const localDate = `${dateValues.year}-${dateValues.month}-${dateValues.day}`;

    const configured = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
            enabled: true,
            show_play_bar: true,
            schedule_mode: 'daily',
            start_date: localDate,
            end_date: localDate,
            daily_start: '00:00',
            daily_end: '23:59',
            question_count: 2,
            answer_seconds: 20,
            difficulty: 'easy',
            prize_amount: 20,
            world_percent: 0,
            min_deposit_period: 'daily',
            min_deposit_amount: 100,
            active_user_period: 'daily'
        })
    });
    assert.equal(configured.status, 200);

    const blockedEvent = await request('/event', { headers: { Authorization: `Bearer ${userToken}` } });
    assert.equal(blockedEvent.status, 200);
    assert.equal(blockedEvent.body.eligibility.can_play, false);
    const blockedStart = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(blockedStart.status, 403);

    const db = new Database(dbPath);
    db.prepare('UPDATE users SET last_login = ? WHERE id = 77').run(new Date().toISOString());
    db.prepare(`INSERT INTO transactions (user_id, transaction_type, amount, balance_before, balance_after, status, created_at)
        VALUES (77, 'deposit', 150, 0, 150, 'completed', ?)`).run(new Date().toISOString());
    db.close();

    const allowedStart = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${userToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(allowedStart.status, 200);
    assert.equal(allowedStart.body.attempt.question_count, 2);
});

test('Quiz Bonus awards only the correct share and prevents another answer after completion', async t => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'quiz-bonus-'));
    const dbPath = path.join(directory, 'quiz.sqlite');
    const previousDbPath = process.env.DB_PATH;
    const previousTokenSecret = process.env.FUND_TOKEN_SECRET;
    const previousRefillUrl = process.env.QUIZ_QUESTION_REFILL_URL;
    const previousRefillKey = process.env.QUIZ_QUESTION_REFILL_API_KEY;
    const previousFetch = global.fetch;
    const tokenSecret = crypto.randomBytes(32).toString('hex');
    process.env.DB_PATH = dbPath;
    process.env.FUND_TOKEN_SECRET = tokenSecret;

    const seed = new Database(dbPath);
    seed.exec(`CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        balance REAL NOT NULL DEFAULT 0,
        bonus_balance REAL NOT NULL DEFAULT 0,
        updated_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    seed.prepare('INSERT INTO users (id, username, balance) VALUES (9, ?, 5)').run('quiz-player');
    seed.exec(`CREATE TABLE quiz_bonus_wallet_ledger (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        attempt_id TEXT NOT NULL UNIQUE,
        user_id INTEGER NOT NULL,
        amount REAL NOT NULL,
        wallet_before REAL NOT NULL,
        wallet_after REAL NOT NULL,
        created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )`);
    seed.prepare(`INSERT INTO quiz_bonus_wallet_ledger
        (attempt_id, user_id, amount, wallet_before, wallet_after) VALUES ('legacy-payout', 9, 3, 0, 3)`).run();
    seed.close();

    let server;
    t.after(async () => {
        if (server) await new Promise(resolve => server.close(resolve));
        if (previousDbPath === undefined) delete process.env.DB_PATH;
        else process.env.DB_PATH = previousDbPath;
        if (previousTokenSecret === undefined) delete process.env.FUND_TOKEN_SECRET;
        else process.env.FUND_TOKEN_SECRET = previousTokenSecret;
        if (previousRefillUrl === undefined) delete process.env.QUIZ_QUESTION_REFILL_URL;
        else process.env.QUIZ_QUESTION_REFILL_URL = previousRefillUrl;
        if (previousRefillKey === undefined) delete process.env.QUIZ_QUESTION_REFILL_API_KEY;
        else process.env.QUIZ_QUESTION_REFILL_API_KEY = previousRefillKey;
        global.fetch = previousFetch;
        fs.rmSync(directory, { recursive: true, force: true });
    });

    delete require.cache[require.resolve('../api-modules/quiz-bonus-api')];
    const quizAPI = require('../api-modules/quiz-bonus-api');
    const app = express();
    app.use('/api/quiz-bonus', quizAPI);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve, reject) => {
        server.once('listening', resolve);
        server.once('error', reject);
    });

    const baseUrl = `http://127.0.0.1:${server.address().port}/api/quiz-bonus`;
    const httpFetch = global.fetch;
    const playerToken = jwt.sign({ uid: 9, uname: 'quiz-player', scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const adminToken = jwt.sign({ role: 'admin', scope: 'root-admin' }, tokenSecret, { expiresIn: '10m' });
    const request = async (route, options = {}) => {
        const response = await httpFetch(`${baseUrl}${route}`, options);
        return { status: response.status, body: await response.json() };
    };
    const adminHeaders = {
        Cookie: `root_admin_session=${adminToken}`,
        'Content-Type': 'application/json'
    };

    const defaultSettings = await request('/admin/settings', { headers: adminHeaders });
    assert.equal(defaultSettings.status, 200);
    assert.equal(defaultSettings.body.settings.show_play_bar, 1);

    const listed = await request('/admin/questions', { headers: adminHeaders });
    assert.equal(listed.status, 200);
    assert.ok(listed.body.questions.every(question =>
        typeof question.question_hash === 'string' &&
        typeof question.source === 'string' &&
        [true, false, 0, 1].includes(question.is_active) &&
        Number.isInteger(question.used_count)
    ));

    process.env.QUIZ_QUESTION_REFILL_URL = 'https://quiz-refill.example/questions';
    process.env.QUIZ_QUESTION_REFILL_API_KEY = 'test-refill-key';
    const generatedQuestion = {
        category: 'world',
        locale: 'en',
        question_type: 'choice',
        difficulty: 'easy',
        prompt: `Refill test ${crypto.randomUUID()}`,
        choices: ['Mars', 'Venus'],
        answer: 'Mars',
        accepted: [],
        explanation: 'Mars is known as the Red Planet.'
    };
    const refillResponse = () => new Response(JSON.stringify({ questions: [generatedQuestion] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
    });
    global.fetch = async (url, options) => {
        assert.equal(String(url), process.env.QUIZ_QUESTION_REFILL_URL);
        assert.equal(options.headers.Authorization, 'Bearer test-refill-key');
        assert.equal(JSON.parse(options.body).response_format, 'json');
        return refillResponse();
    };
    const refill = await request('/admin/questions/refill', { method: 'POST', headers: adminHeaders });
    assert.equal(refill.status, 200);
    assert.equal(refill.body.inserted, 1);
    const duplicateRefill = await request('/admin/questions/refill', { method: 'POST', headers: adminHeaders });
    assert.equal(duplicateRefill.status, 200);
    assert.equal(duplicateRefill.body.inserted, 0);

    global.fetch = async () => new Response('{"questions":"invalid"}', {
        status: 200,
        headers: { 'Content-Type': 'application/json' }
    });
    const invalidRefill = await request('/admin/questions/refill', { method: 'POST', headers: adminHeaders });
    assert.equal(invalidRefill.status, 502);
    assert.doesNotMatch(invalidRefill.body.message, /invalid shape|JSON|field types/i);
    global.fetch = httpFetch;

    const allQuestions = await request('/admin/questions', { headers: adminHeaders });
    for (const question of allQuestions.body.questions) {
        await request(`/admin/questions/${question.id}`, { method: 'DELETE', headers: adminHeaders });
    }

    for (const prompt of ['የመጀመሪያ ሙከራ', 'ሁለተኛ ሙከራ', 'ሶስተኛ ሙከራ', 'አራተኛ ሙከራ']) {
        const created = await request('/admin/questions', {
            method: 'POST',
            headers: adminHeaders,
            body: JSON.stringify({
                category: 'ethiopia',
                locale: 'am',
                question_type: 'choice',
                difficulty: 'easy',
                prompt,
                choices: ['right', 'wrong'],
                answer: 'right',
                accepted: [],
                explanation: '',
                active: true
            })
        });
        assert.equal(created.status, 201);
    }

    const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit'
    }).formatToParts(new Date());
    const dateValues = Object.fromEntries(dateParts.map(part => [part.type, part.value]));
    const localDate = `${dateValues.year}-${dateValues.month}-${dateValues.day}`;
    const configured = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
            enabled: true,
            show_play_bar: false,
            schedule_mode: 'daily',
            start_date: localDate,
            end_date: localDate,
            daily_start: '00:00',
            daily_end: '23:59',
            question_count: 2,
            answer_seconds: 20,
            difficulty: 'easy',
            prize_amount: 20,
            world_percent: 0
        })
    });
    assert.equal(configured.status, 200);
    assert.equal(configured.body.settings.show_play_bar, 0);
    const publicEvent = await request('/event');
    assert.equal(publicEvent.status, 200);
    assert.equal(publicEvent.body.event.show_play_bar, false);

    const started = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(started.status, 200);
    assert.equal(started.body.attempt.question.total, 2);
    assert.equal(started.body.attempt.round_no, 1);
    assert.equal(Object.prototype.hasOwnProperty.call(started.body.attempt.question, 'answer'), false);

    const firstAnswer = await request(`/attempt/${started.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'right', question_id: started.body.attempt.question.id })
    });
    assert.equal(firstAnswer.status, 200);
    assert.equal(firstAnswer.body.completed, false);

    const repeatedFirstAnswer = await request(`/attempt/${started.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'right', question_id: started.body.attempt.question.id })
    });
    assert.equal(repeatedFirstAnswer.status, 409);

    const currentQuestion = await request(`/attempt/${started.body.attempt.id}/current`, {
        headers: { Authorization: `Bearer ${playerToken}` }
    });
    assert.equal(currentQuestion.status, 200);
    const secondAnswer = await request(`/attempt/${started.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'wrong', question_id: currentQuestion.body.attempt.question.id })
    });
    assert.equal(secondAnswer.status, 200);
    assert.equal(secondAnswer.body.completed, true);
    assert.equal(secondAnswer.body.correct_count, 1);
    assert.equal(secondAnswer.body.payout, 10);
    assert.equal(secondAnswer.body.bonus_wallet_balance, 10);

    const duplicate = await request(`/attempt/${started.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'right', question_id: currentQuestion.body.attempt.question.id })
    });
    assert.equal(duplicate.status, 409);

    const finalDB = new Database(dbPath, { readonly: true });
    const finalUser = finalDB.prepare('SELECT balance, bonus_balance FROM users WHERE id = 9').get();
    assert.equal(finalUser.balance, 5);
    assert.equal(finalUser.bonus_balance, 10);
    assert.deepEqual(finalDB.prepare('SELECT attempt_id, wallet_type FROM quiz_bonus_wallet_ledger ORDER BY id').all(), [
        { attempt_id: 'legacy-payout', wallet_type: 'balance' },
        { attempt_id: started.body.attempt.id, wallet_type: 'bonus_balance' }
    ]);
    finalDB.close();

    const firstRoundQuestionIds = new Set([
        started.body.attempt.question.id,
        currentQuestion.body.attempt.question.id
    ]);
    const nextPeriodSettings = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
            enabled: true,
            schedule_mode: 'date_range',
            start_date: localDate,
            end_date: localDate,
            daily_start: '00:00',
            daily_end: '23:59',
            question_count: 2,
            answer_seconds: 20,
            difficulty: 'easy',
            prize_amount: 20,
            world_percent: 0
        })
    });
    assert.equal(nextPeriodSettings.status, 200);
    assert.equal(nextPeriodSettings.body.settings.show_play_bar, 0);
    const secondRoundQuiz = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(secondRoundQuiz.status, 200);
    assert.equal(secondRoundQuiz.body.attempt.round_no, 1);
    assert.equal(firstRoundQuestionIds.has(secondRoundQuiz.body.attempt.question.id), false);
    const secondQuizFirst = await request(`/attempt/${secondRoundQuiz.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'wrong', question_id: secondRoundQuiz.body.attempt.question.id })
    });
    assert.equal(secondQuizFirst.status, 200);
    const secondQuizCurrent = await request(`/attempt/${secondRoundQuiz.body.attempt.id}/current`, {
        headers: { Authorization: `Bearer ${playerToken}` }
    });
    assert.equal(firstRoundQuestionIds.has(secondQuizCurrent.body.attempt.question.id), false);
    const secondQuizFinal = await request(`/attempt/${secondRoundQuiz.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'wrong', question_id: secondQuizCurrent.body.attempt.question.id })
    });
    assert.equal(secondQuizFinal.body.completed, true);

    const yesterday = new Date(`${localDate}T00:00:00.000Z`);
    yesterday.setUTCDate(yesterday.getUTCDate() - 1);
    const nextCycleSettings = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({
            enabled: true,
            schedule_mode: 'date_range',
            start_date: yesterday.toISOString().slice(0, 10),
            end_date: localDate,
            daily_start: '00:00',
            daily_end: '23:59',
            question_count: 2,
            answer_seconds: 20,
            difficulty: 'easy',
            prize_amount: 20,
            world_percent: 0
        })
    });
    assert.equal(nextCycleSettings.status, 200);
    const nextRoundQuiz = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${playerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(nextRoundQuiz.status, 200);
    assert.equal(nextRoundQuiz.body.attempt.round_no, 2);

    const timeoutSeed = new Database(dbPath);
    timeoutSeed.prepare('INSERT INTO users (id, username, balance) VALUES (10, ?, 0)').run('timer-player');
    timeoutSeed.prepare('UPDATE quiz_bonus_settings SET question_count = 1, answer_seconds = 5 WHERE id = 1').run();
    timeoutSeed.close();
    const timerPlayerToken = jwt.sign({ uid: 10, uname: 'timer-player', scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const timedAttempt = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${timerPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(timedAttempt.status, 200);
    const timeoutDB = new Database(dbPath);
    timeoutDB.prepare('UPDATE quiz_bonus_attempts SET question_started_at = ? WHERE id = ?')
        .run(new Date(Date.now() - 10000).toISOString(), timedAttempt.body.attempt.id);
    timeoutDB.close();
    const timedOutAnswer = await request(`/attempt/${timedAttempt.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${timerPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: '', question_id: timedAttempt.body.attempt.question.id })
    });
    assert.equal(timedOutAnswer.status, 200);
    assert.equal(timedOutAnswer.body.timed_out, true);
    assert.equal(timedOutAnswer.body.correct_count, 0);
    assert.equal(timedOutAnswer.body.payout, 0);

    const fallbackSeed = new Database(dbPath);
    fallbackSeed.prepare('INSERT INTO users (id, username, balance) VALUES (11, ?, 0)').run('fallback-player');
    fallbackSeed.prepare(`INSERT INTO quiz_bonus_questions
        (category, locale, question_type, difficulty, prompt, choices_json, answer, accepted_json, active)
        VALUES ('ethiopia', 'am', 'choice', 'medium', ?, ?, 'right', '[]', 1)`)
        .run('የመካከለኛ ደረጃ ጥያቄ', JSON.stringify(['right', 'wrong']));
    fallbackSeed.prepare(`UPDATE quiz_bonus_settings SET question_count = 2, answer_seconds = 20,
        difficulty = 'medium' WHERE id = 1`).run();
    fallbackSeed.close();
    const fallbackPlayerToken = jwt.sign({ uid: 11, uname: 'fallback-player', scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const fallbackAttempt = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${fallbackPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(fallbackAttempt.status, 200);
    const fallbackDB = new Database(dbPath, { readonly: true });
    const fallbackQuestionIds = JSON.parse(fallbackDB.prepare(
        'SELECT question_ids_json FROM quiz_bonus_attempts WHERE id = ?'
    ).get(fallbackAttempt.body.attempt.id).question_ids_json);
    fallbackDB.close();
    assert.equal(fallbackQuestionIds.length, 2);
    assert.equal(new Set(fallbackQuestionIds).size, 2);

    const nonStopSeed = new Database(dbPath);
    nonStopSeed.prepare('INSERT INTO users (id, username, balance) VALUES (12, ?, 0)').run('non-stop-player');
    nonStopSeed.close();
    const nonStopPlayerToken = jwt.sign({ uid: 12, uname: 'non-stop-player', scope: 'app' }, tokenSecret, { expiresIn: '10m' });
    const expiredDate = new Date(`${localDate}T00:00:00.000Z`);
    expiredDate.setUTCDate(expiredDate.getUTCDate() - 2);
    const expiredLocalDate = expiredDate.toISOString().slice(0, 10);
    const nonStopSettings = {
        enabled: true,
        non_stop_enabled: true,
        schedule_mode: 'date_range',
        start_date: expiredLocalDate,
        end_date: expiredLocalDate,
        daily_start: '00:00',
        daily_end: '23:59',
        question_count: 1,
        answer_seconds: 20,
        difficulty: 'mixed',
        prize_amount: 10,
        world_percent: 0
    };
    const enabledNonStop = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify(nonStopSettings)
    });
    assert.equal(enabledNonStop.status, 200);
    const nonStopEvent = await request('/event', {
        headers: { Authorization: `Bearer ${nonStopPlayerToken}` }
    });
    assert.equal(nonStopEvent.body.event.status, 'active');
    assert.equal(nonStopEvent.body.event.non_stop_enabled, true);

    const nonStopFirst = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${nonStopPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(nonStopFirst.status, 200);
    const nonStopFirstAnswer = await request(`/attempt/${nonStopFirst.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${nonStopPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'right', question_id: nonStopFirst.body.attempt.question.id })
    });
    assert.equal(nonStopFirstAnswer.status, 200);
    assert.equal(nonStopFirstAnswer.body.completed, true);
    const afterFirstNonStopPlay = await request('/event', {
        headers: { Authorization: `Bearer ${nonStopPlayerToken}` }
    });
    assert.equal(afterFirstNonStopPlay.body.attempt, null);

    const nonStopSecond = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${nonStopPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(nonStopSecond.status, 200);
    assert.notEqual(nonStopSecond.body.attempt.id, nonStopFirst.body.attempt.id);
    assert.notEqual(nonStopSecond.body.attempt.question.id, nonStopFirst.body.attempt.question.id);
    const nonStopSecondAnswer = await request(`/attempt/${nonStopSecond.body.attempt.id}/answer`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${nonStopPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ answer: 'wrong', question_id: nonStopSecond.body.attempt.question.id })
    });
    assert.equal(nonStopSecondAnswer.status, 200);
    assert.equal(nonStopSecondAnswer.body.completed, true);

    const stoppedNonStop = await request('/admin/settings', {
        method: 'PUT',
        headers: adminHeaders,
        body: JSON.stringify({ ...nonStopSettings, enabled: false })
    });
    assert.equal(stoppedNonStop.status, 200);
    const stoppedEvent = await request('/event');
    assert.equal(stoppedEvent.body.event.status, 'disabled');
    const startAfterStop = await request('/start', {
        method: 'POST',
        headers: { Authorization: `Bearer ${nonStopPlayerToken}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({})
    });
    assert.equal(startAfterStop.status, 409);

    const nonStopDB = new Database(dbPath, { readonly: true });
    const nonStopAttempts = nonStopDB.prepare(
        'SELECT event_key FROM quiz_bonus_attempts WHERE user_id = 12 ORDER BY started_at'
    ).all();
    nonStopDB.close();
    assert.equal(nonStopAttempts.length, 2);
    assert.notEqual(nonStopAttempts[0].event_key, nonStopAttempts[1].event_key);
});
