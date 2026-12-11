'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ensureSchema, getRaceClock, roundClock } = require('../api-modules/cashier-racing-api');

const EPOCH = Date.UTC(2026, 0, 1);

class PgMock {
    constructor() {
        this.schedule = null;
    }

    async query(sql, values = []) {
        const normalized = sql.replace(/\s+/g, ' ').trim().toLowerCase();
        if (normalized.startsWith('select transition_at, first_round from cashier_racing_schedule')) {
            return { rows: this.schedule ? [{ ...this.schedule }] : [], rowCount: this.schedule ? 1 : 0 };
        }
        if (normalized.startsWith('insert into cashier_racing_schedule')) {
            if (!this.schedule) {
                this.schedule = { transition_at: Number(values[0]), first_round: Number(values[1]) };
                return { rows: [], rowCount: 1 };
            }
        }
        return { rows: [], rowCount: 0 };
    }
}

test('starts the next racing event 5 seconds after the 20-second race', () => {
    assert.deepEqual(
        [0, 59_999, 60_000, 79_999, 80_000, 84_999, 85_000].map(offset => {
            const { round, startedAt, phase, phaseEndsAt } = roundClock(EPOCH + offset);
            return { round, startedAt: startedAt - EPOCH, phase, phaseEndsAt: phaseEndsAt - EPOCH };
        }),
        [
            { round: 1, startedAt: 0, phase: 'betting', phaseEndsAt: 60_000 },
            { round: 1, startedAt: 0, phase: 'betting', phaseEndsAt: 60_000 },
            { round: 1, startedAt: 0, phase: 'racing', phaseEndsAt: 80_000 },
            { round: 1, startedAt: 0, phase: 'racing', phaseEndsAt: 80_000 },
            { round: 1, startedAt: 0, phase: 'result', phaseEndsAt: 85_000 },
            { round: 1, startedAt: 0, phase: 'result', phaseEndsAt: 85_000 },
            { round: 2, startedAt: 85_000, phase: 'betting', phaseEndsAt: 145_000 }
        ]
    );
});

test('preserves the current round number through the shorter-result transition', async () => {
    const transitionAt = EPOCH + 85_000;
    const db = new PgMock();
    db.schedule = { transition_at: transitionAt, first_round: 2 };

    assert.deepEqual(await getRaceClock(db, transitionAt - 1), {
        round: 1,
        startedAt: EPOCH,
        now: transitionAt - 1,
        phase: 'result',
        phaseEndsAt: transitionAt,
        betClosesAt: EPOCH + 60_000
    });
    assert.deepEqual(await getRaceClock(db, transitionAt), {
        round: 2,
        startedAt: transitionAt,
        now: transitionAt,
        phase: 'betting',
        phaseEndsAt: transitionAt + 60_000,
        betClosesAt: transitionAt + 60_000
    });
});

test('persists the transition schedule and starts the next event without skipping a round', async () => {
    const db = new PgMock();
    await ensureSchema(db);
    const scheduleResult = await db.query(
        'SELECT transition_at, first_round FROM cashier_racing_schedule WHERE id = 1'
    );
    const schedule = scheduleResult.rows[0];
    const legacyRound = roundClock(schedule.transition_at - 85_000, { roundDurationMs: 90_000 });
    assert.equal(schedule.first_round, legacyRound.round + 1);
    assert.equal(schedule.transition_at, legacyRound.startedAt + 85_000);

    const persistedSchedule = { ...schedule };
    await ensureSchema(db);
    const persistedResult = await db.query(
        'SELECT transition_at, first_round FROM cashier_racing_schedule WHERE id = 1'
    );
    assert.deepEqual(persistedResult.rows[0], persistedSchedule);
    assert.equal((await getRaceClock(db, schedule.transition_at)).round, schedule.first_round);
});
