const test = require('node:test');
const assert = require('node:assert/strict');
const {
    buildBalancedChildAgentShifts,
    getCorepayEligibleChildAgents
} = require('../api-modules/child-agent-shift-schedule');

test('divides the full day equally between two child agents', () => {
    const shifts = buildBalancedChildAgentShifts(2);

    assert.deepEqual(shifts, [
        { groupNumber: 1, shiftStart: '00:00', durationMinutes: 720 },
        { groupNumber: 1, shiftStart: '12:00', durationMinutes: 720 }
    ]);
});

test('divides the full day into minute-accurate shifts for five child agents', () => {
    const shifts = buildBalancedChildAgentShifts(5);

    assert.deepEqual(
        shifts.map(shift => shift.shiftStart),
        ['00:00', '04:48', '09:36', '14:24', '19:12']
    );
    assert.ok(shifts.every(shift => shift.groupNumber === 1));
    assert.ok(shifts.every(shift => shift.durationMinutes === 288));
});

test('every group below six covers one full day without gaps or overlaps', () => {
    for (let agentCount = 1; agentCount < 6; agentCount += 1) {
        const shifts = buildBalancedChildAgentShifts(agentCount);
        let nextStartMinute = 0;
        shifts.forEach(shift => {
            const startMinute = Number(shift.shiftStart.slice(0, 2)) * 60 +
                Number(shift.shiftStart.slice(3, 5));
            assert.equal(startMinute, nextStartMinute);
            nextStartMinute += shift.durationMinutes;
        });
        assert.equal(nextStartMinute, 1440);
    }
});

test('balances six four-hour shifts in the first full-day group', () => {
    const shifts = buildBalancedChildAgentShifts(6);

    assert.deepEqual(
        shifts.map(shift => shift.shiftStart),
        ['00:00', '04:00', '08:00', '12:00', '16:00', '20:00']
    );
    assert.ok(shifts.every(shift => shift.groupNumber === 1));
    assert.ok(shifts.every(shift => shift.durationMinutes === 240));
    assert.equal(Number(shifts[5].shiftStart.slice(0, 2)) * 60 + shifts[5].durationMinutes, 1440);
});

test('groups more than six agents into independent full-day rotations', () => {
    const shifts = buildBalancedChildAgentShifts(14);
    assert.equal(shifts.length, 14);
    assert.deepEqual(
        shifts.map(shift => shift.groupNumber),
        [...Array(6).fill(1), ...Array(6).fill(2), 3, 3]
    );
    assert.deepEqual(
        shifts.slice(12).map(shift => [shift.shiftStart, shift.durationMinutes]),
        [['00:00', 720], ['12:00', 720]]
    );

    for (const groupNumber of [1, 2, 3]) {
        const group = shifts.filter(shift => shift.groupNumber === groupNumber);
        let nextStartMinute = 0;
        group.forEach(shift => {
            const startMinute = Number(shift.shiftStart.slice(0, 2)) * 60 +
                Number(shift.shiftStart.slice(3, 5));
            assert.equal(startMinute, nextStartMinute);
            nextStartMinute += shift.durationMinutes;
        });
        assert.equal(nextStartMinute, 1440);
    }
    assert.ok(shifts.slice(0, 12).every(shift => shift.durationMinutes === 240));
});

test('a one-agent remainder receives its own full-day group', () => {
    const shifts = buildBalancedChildAgentShifts(7);

    assert.equal(shifts[6].groupNumber, 2);
    assert.equal(shifts[6].shiftStart, '00:00');
    assert.equal(shifts[6].durationMinutes, 1440);
});

test('rejects invalid agent counts', () => {
    assert.throws(() => buildBalancedChildAgentShifts(-1), TypeError);
});

test('only Child Agents with a saved COREPAY account are eligible for shift balancing', () => {
    const agents = [
        { id: 1, corepay_account_ready: true },
        { id: 2, corepay_account_ready: false },
        { id: 3, corepay_account_ready: true }
    ];

    assert.deepEqual(
        getCorepayEligibleChildAgents(agents).map(agent => agent.id),
        [1, 3]
    );
});
