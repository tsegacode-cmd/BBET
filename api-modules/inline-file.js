const INLINE_MIME_TYPES = new Set([
    'image/jpeg',
    'image/png',
    'image/gif',
    'image/webp',
    'image/bmp',
    'application/pdf'
]);

function detectMimeType(data, declaredMimeType) {
    if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
        return 'image/png';
    }
    if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) {
        return 'image/jpeg';
    }
    if (data.length >= 6 && /^GIF8[79]a$/.test(data.toString('ascii', 0, 6))) {
        return 'image/gif';
    }
    if (data.length >= 12 &&
        data.toString('ascii', 0, 4) === 'RIFF' &&
        data.toString('ascii', 8, 12) === 'WEBP') {
        return 'image/webp';
    }
    if (data.length >= 2 && data.toString('ascii', 0, 2) === 'BM') {
        return 'image/bmp';
    }
    if (data.length >= 5 && data.toString('ascii', 0, 5) === '%PDF-') {
        return 'application/pdf';
    }
    return INLINE_MIME_TYPES.has(declaredMimeType) ? declaredMimeType : 'application/octet-stream';
}

function sendInlineFile(res, declaredMimeType, data) {
    if (!Buffer.isBuffer(data) && !(data instanceof Uint8Array)) {
        throw new TypeError('Inline file data must be a byte buffer.');
    }
    const buffer = Buffer.from(data);
    res.set({
        'Content-Type': detectMimeType(buffer, declaredMimeType),
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff'
    });
    return res.send(buffer);
}

module.exports = { detectMimeType, sendInlineFile };
