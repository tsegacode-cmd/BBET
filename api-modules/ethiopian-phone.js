'use strict';

function normalizeEthiopianPhone(value) {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    const digits = trimmed.replace(/\D/g, '');
    if (!/^\+?[\d\s().-]+$/.test(trimmed)) return null;

    let nationalNumber = digits;
    if (nationalNumber.startsWith('251')) nationalNumber = nationalNumber.slice(3);
    if (nationalNumber.startsWith('0')) nationalNumber = nationalNumber.slice(1);
    if (!/^9\d{8}$/.test(nationalNumber)) return null;
    return `+251${nationalNumber}`;
}

module.exports = { normalizeEthiopianPhone };
