const test = require('node:test');
const assert = require('node:assert/strict');
const { formatShiftTime, formatShiftWindow } = require('../public/js/child-agent-shift-time-format');

test('formats midnight and noon in 12-hour AM/PM time', () => {
    assert.equal(formatShiftTime('00:00'), '12:00 AM');
    assert.equal(formatShiftTime('12:00'), '12:00 PM');
    assert.equal(formatShiftTime('13:05'), '1:05 PM');
});

test('marks midnight shift endings as the next day', () => {
    assert.equal(formatShiftWindow('20:00', '24:00'), '8:00 PM–12:00 AM (next day)');
});

test('leaves invalid time values visible for diagnosis', () => {
    assert.equal(formatShiftTime('invalid'), 'invalid');
});
