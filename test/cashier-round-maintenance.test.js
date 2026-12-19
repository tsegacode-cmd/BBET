'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const express = require('express');
const http = require('node:http');
const path = require('node:path');
const cashierRedKeno = require('../api-modules/cashier-redkeno-api');
const cashierSpinWinVr = require('../api-modules/cashier-spinwin-vr-api');
const cashierVirtualFootball = require('../api-modules/cashier-virtual-football-api');

class PgMock {
    constructor() {
        this.redKenoClock = null;
        this.redKenoBets = [];
        this.redKenoDraws = new Map();
        this.redKenoBalance = 0;
        this.virtualFootballClock = null;
        this.virtualFootballRounds = [];
        this.spinWinRounds = [];
        this.nextSpinWinRoundId = 1;
    }

    async query(sql, values = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
        const result = rows => ({ rows, rowCount: rows.length });

        if (normalized.includes('information_schema.columns')) return result([]);
        if (normalized.includes('insert into cashier_red_keno_clock')) {
            const initialClock = sql.match(/VALUES\s*\(1,\s*(\d+)\)/i);
            if (!this.redKenoClock && initialClock) this.redKenoClock = Number(initialClock[1]);
            return result([]);
        }
        if (normalized.startsWith('insert into cashier_virtual_football_clock_state')) {
            if (!this.virtualFootballClock) {
                this.virtualFootballClock = {
                    transition_at: Number(values[0]),
                    transition_round: Number(values[1])
                };
            }
            return result([]);
        }
        if (normalized.startsWith('select started_at from cashier_red_keno_clock')) {
            return result(this.redKenoClock == null ? [] : [{ started_at: this.redKenoClock }]);
        }
        if (normalized.startsWith('update cashier_red_keno_clock')) {
            this.redKenoClock = Number(values[0]);
            return { rows: [], rowCount: 1 };
        }
        if (normalized.startsWith('select transition_at, transition_round from cashier_virtual_football_clock_state')) {
            return result(this.virtualFootballClock ? [{ ...this.virtualFootballClock }] : []);
        }
        if (normalized.includes('select timer_duration_seconds from game_control')) {
            return result([{ timer_duration_seconds: 31 }]);
        }
        if (normalized.startsWith('select rtp, minimum_rtp, standard_rtp, high_rtp')) return result([]);
        if (normalized.startsWith('select target_rtp from cashier_game_wallets')) return result([]);

        if (normalized.startsWith('insert into cashier_red_keno_bets')) {
            const bet = {
                id: this.redKenoBets.length + 1,
                cashier_id: Number(values[0]),
                client_request_id: values[1],
                round: Number(values[2]),
                interval_seconds: Number(values[3]),
                spot: Number(values[4]),
                picks_json: values[5],
                stake: Number(values[6]),
                rtp: Number(values[7]),
                status: 'open',
                payout: 0,
                hits_json: null,
                ticket_code: 'TEST-TICKET',
                potential_win: 0,
                slip_number: 1
            };
            this.redKenoBets.push(bet);
            return { rows: [{ id: bet.id }], rowCount: 1 };
        }
        if (normalized.startsWith('select distinct round, interval_seconds from cashier_red_keno_bets')) {
            return result(this.redKenoBets.filter(bet => bet.status === 'open' &&
                bet.round <= Number(values[0])).map(bet => ({
                round: bet.round,
                interval_seconds: bet.interval_seconds
            })));
        }
        if (normalized.startsWith('select id, cashier_id from cashier_red_keno_bets')) {
            return result(this.redKenoBets.filter(bet => bet.round === Number(values[0]) &&
                bet.interval_seconds === Number(values[1]) && bet.status === 'open')
                .map(({ id, cashier_id }) => ({ id, cashier_id })));
        }
        if (normalized.startsWith('select * from cashier_red_keno_bets where id =')) {
            const bet = this.redKenoBets.find(item => item.id === Number(values[0]) &&
                item.cashier_id === Number(values[1]));
            return result(bet ? [{ ...bet }] : []);
        }
        if (normalized.startsWith('select numbers from red_keno_draws')) {
            const draw = this.redKenoDraws.get(`${values[0]}:${values[1]}`);
            return result(draw ? [{ numbers: draw.numbers }] : []);
        }
        if (normalized.startsWith('select red_keno_balance from agent_cashiers')) {
            return result([{ red_keno_balance: this.redKenoBalance }]);
        }
        if (normalized.startsWith('insert into red_keno_draws')) {
            this.redKenoDraws.set(`${values[0]}:${values[1]}`, { numbers: values[2], created_at: new Date() });
            return { rows: [], rowCount: 1 };
        }
        if (normalized.startsWith('update red_keno_draws')) return { rows: [], rowCount: 1 };
        if (normalized.startsWith('update cashier_red_keno_bets set status =')) {
            const bet = this.redKenoBets.find(item => item.id === Number(values[5]) &&
                item.cashier_id === Number(values[6]));
            if (bet) {
                bet.status = values[0];
                bet.payout = Number(values[1]);
                bet.hits_json = values[2];
                bet.settled_at = values[3];
                bet.expires_at = values[4];
            }
            return { rows: [], rowCount: bet ? 1 : 0 };
        }
        if (normalized.startsWith('update agent_cashiers set red_keno_balance')) {
            this.redKenoBalance = Number(values[0]);
            return { rows: [], rowCount: 1 };
        }
        if (normalized.startsWith('select status from cashier_red_keno_bets')) {
            const bet = this.redKenoBets.find(item => item.client_request_id === values[0]);
            return result(bet ? [{ status: bet.status }] : []);
        }

        if (normalized.startsWith('select * from cashier_spinwin_vr_rounds')) {
            if (normalized.includes("status='open'")) {
                const round = this.spinWinRounds.filter(item => item.cashier_id === Number(values[0]) &&
                    item.status === 'open').sort((a, b) => b.id - a.id)[0];
                return result(round ? [{ ...round }] : []);
            }
            if (normalized.includes("status='settled'")) {
                const round = this.spinWinRounds.filter(item => item.cashier_id === Number(values[0]) &&
                    item.status === 'settled').sort((a, b) => b.id - a.id)[0];
                return result(round ? [{ ...round }] : []);
            }
        }
        if (normalized.startsWith('insert into cashier_spinwin_vr_rounds')) {
            const round = {
                id: this.nextSpinWinRoundId++,
                cashier_id: Number(values[0]),
                starts_at: values[1],
                closes_at: values[2],
                status: 'open',
                server_seed: values[3],
                server_seed_hash: values[4],
                client_seed: values[5],
                nonce: values[6],
                created_at: values[7],
                winning_number: null,
                settled_at: null
            };
            this.spinWinRounds.push(round);
            return result([{ ...round }]);
        }
        if (normalized.startsWith('update cashier_spinwin_vr_rounds set closes_at')) {
            const round = this.spinWinRounds.find(item => item.id === Number(values[1]));
            if (round) round.closes_at = values[0];
            return { rows: [], rowCount: round ? 1 : 0 };
        }
        if (normalized.startsWith('update cashier_spinwin_vr_rounds set status=\'settling\'')) {
            const round = this.spinWinRounds.find(item => item.id === Number(values[0]));
            if (round) round.status = 'settling';
            return { rows: [], rowCount: round ? 1 : 0 };
        }
        if (normalized.startsWith('update cashier_spinwin_vr_rounds set status=\'settled\'')) {
            const round = this.spinWinRounds.find(item => item.id === Number(values[2]));
            if (round) {
                round.status = 'settled';
                round.settled_at = values[0];
                round.winning_number = values[1];
            }
            return { rows: [], rowCount: round ? 1 : 0 };
        }
        if (normalized.startsWith('select id, winning_number, server_seed, server_seed_hash, settled_at from cashier_spinwin_vr_rounds')) {
            const round = this.spinWinRounds.find(item => item.id === Number(values[0]));
            return result(round ? [{
                id: round.id,
                winning_number: round.winning_number,
                server_seed: round.server_seed,
                server_seed_hash: round.server_seed_hash,
                settled_at: round.settled_at
            }] : []);
        }
        if (normalized.startsWith('select * from cashier_spinwin_vr_tickets')) return result([]);
        if (normalized.startsWith('select id from cashier_spinwin_vr_rounds')) {
            const requestedStatus = normalized.includes("status = 'open'") ? 'open' : 'settled';
            const round = this.spinWinRounds.filter(item => item.cashier_id === Number(values[0]) &&
                item.status === requestedStatus).sort((a, b) => b.id - a.id)[0];
            return result(round ? [{ id: round.id }] : []);
        }
        if (normalized.startsWith('select matches_json from cashier_virtual_football_rounds')) {
            const round = this.virtualFootballRounds.find(item => item.round === Number(values[0]));
            return result(round ? [{ matches_json: round.matches_json }] : []);
        }
        if (normalized.startsWith('insert into cashier_virtual_football_rounds')) {
            const round = {
                round: Number(values[0]),
                started_at: Number(values[1]),
                matches_json: values[2]
            };
            this.virtualFootballRounds.push(round);
            return result([{ ...round }]);
        }
        if (normalized.startsWith('select 1 from cashier_virtual_football_rounds')) {
            return result(this.virtualFootballRounds.length ? [{ '?column?': 1 }] : []);
        }
        if (normalized.startsWith('select id, round from cashier_virtual_football_tickets')) return result([]);
        if (normalized.startsWith('select id, round, status from cashier_virtual_football_tickets')) return result([]);
        if (normalized.startsWith('select 1 from cashier_spinwin_vr_rounds')) {
            const round = this.spinWinRounds.find(item => item.cashier_id === Number(values[0]) &&
                item.status === 'open' && item.id !== Number(values[1]));
            return result(round ? [{ '?column?': 1 }] : []);
        }
        if (normalized.startsWith('select status from cashier_spinwin_vr_rounds')) {
            const round = this.spinWinRounds.find(item => item.id === Number(values[0]));
            return result(round ? [{ status: round.status }] : []);
        }

        return { rows: [], rowCount: 0 };
    }

    async connect() {
        return { query: this.query.bind(this), release() {} };
    }
}

test('cashier Red Keno round scheduler skips overlapping executions', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '..', 'api-modules', 'cashier-redkeno-api.js'),
        'utf8'
    );
    assert.match(source, /if \(advanceServerRoundsInFlight\) return;/);
    assert.match(source, /finally \{\s+if \(client\) client\.release\(\);\s+advanceServerRoundsInFlight = false;/);
});

async function requestJson(url) {
    return new Promise((resolve, reject) => {
        http.get(url, { agent: false }, response => {
            let body = '';
            response.setEncoding('utf8');
            response.on('data', chunk => { body += chunk; });
            response.on('end', () => {
                try {
                    assert.equal(response.statusCode, 200);
                    resolve(JSON.parse(body));
                } catch (error) {
                    reject(error);
                }
            });
        }).on('error', reject);
    });
}

test('cashier game rounds advance through awaited PostgreSQL queries', async t => {
    const db = new PgMock();
    const redKenoClockStartedAt = Date.now() - 32_000;

    await cashierRedKeno.ensureSchema(db);
    await db.query('UPDATE cashier_red_keno_clock SET started_at = $1 WHERE id = 1', [redKenoClockStartedAt]);
    await db.query(`INSERT INTO cashier_red_keno_bets
        (cashier_id, client_request_id, round, interval_seconds, spot, picks_json, stake, rtp)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [1, 'server-maintenance-test', 1_000_000_001, 31, 1, '[79]', 1, 95]);

    const activeTimers = [];
    const originalSetInterval = global.setInterval;
    global.setInterval = (...args) => {
        const timer = originalSetInterval(...args);
        activeTimers.push(timer);
        return timer;
    };
    cashierRedKeno.createCashierRedKenoRouter({
        db,
        getCashierFromRequest: async () => null
    });

    const app = express();
    const spinWinRouter = cashierSpinWinVr.createCashierSpinWinVrRouter({
        db,
        getCashierFromRequest: async () => ({ id: 1 })
    });
    app.use('/spinwin', spinWinRouter);
    await cashierVirtualFootball.ensureSchema(db);
    cashierVirtualFootball.createCashierVirtualFootballRouter({
        db,
        getCashierFromRequest: async () => null
    });
    global.setInterval = originalSetInterval;
    t.after(() => activeTimers.forEach(timer => clearInterval(timer)));

    const server = await new Promise(resolve => {
        const listeningServer = app.listen(0, '127.0.0.1', () => resolve(listeningServer));
    });
    t.after(() => new Promise((resolve, reject) => {
        server.closeAllConnections();
        server.close(error => error ? reject(error) : resolve());
    }));

    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    await requestJson(`${baseUrl}/spinwin/round`);
    const initialSpinRoundResult = await db.query(
        `SELECT id FROM cashier_spinwin_vr_rounds
         WHERE cashier_id = $1 AND status = 'open'`,
        [1]
    );
    assert.ok(initialSpinRoundResult.rows[0]);
    const spinWinRoundId = initialSpinRoundResult.rows[0].id;
    await db.query('UPDATE cashier_spinwin_vr_rounds SET closes_at = $1 WHERE id = $2',
        [new Date(Date.now() - 1_000).toISOString(), spinWinRoundId]);
    await requestJson(`${baseUrl}/spinwin/round`);

    await new Promise(resolve => setTimeout(resolve, 1_100));

    const drawResult = await db.query(`SELECT numbers FROM red_keno_draws
        WHERE round = $1 AND interval_seconds = $2`, [1_000_000_001, 31]);
    assert.ok(drawResult.rows[0]);
    assert.equal(JSON.parse(drawResult.rows[0].numbers).length, 20);
    const betResult = await db.query(
        'SELECT status FROM cashier_red_keno_bets WHERE client_request_id = $1',
        ['server-maintenance-test']
    );
    assert.notEqual(betResult.rows[0].status, 'open');

    const spinWinStatus = await db.query(
        'SELECT status FROM cashier_spinwin_vr_rounds WHERE id = $1',
        [spinWinRoundId]
    );
    assert.equal(spinWinStatus.rows[0].status, 'settled');
    const nextSpinRound = await db.query(`SELECT 1 FROM cashier_spinwin_vr_rounds
        WHERE cashier_id = $1 AND status = 'open' AND id != $2`, [1, spinWinRoundId]);
    assert.ok(nextSpinRound.rows[0]);
    const virtualFootballRound = await db.query(
        'SELECT 1 FROM cashier_virtual_football_rounds LIMIT 1'
    );
    assert.ok(virtualFootballRound.rows[0]);
});
