(function (root, factory) {
    'use strict';

    const timeFormat = factory();
    if (typeof module === 'object' && module.exports) module.exports = timeFormat;
    if (root) root.ChildAgentShiftTimeFormat = timeFormat;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    function formatShiftTime(value) {
        const time = String(value == null ? '' : value);
        if (time === '24:00') return '12:00 AM (next day)';

        const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
        if (!match) return time || '—';

        const hour = Number(match[1]);
        const displayHour = hour % 12 || 12;
        return `${displayHour}:${match[2]} ${hour < 12 ? 'AM' : 'PM'}`;
    }

    function formatShiftWindow(start, end) {
        return `${formatShiftTime(start)}–${formatShiftTime(end)}`;
    }

    return { formatShiftTime, formatShiftWindow };
});
