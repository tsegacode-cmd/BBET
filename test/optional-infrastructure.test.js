const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const cache = require('../api-modules/optional-cache');
const storage = require('../api-modules/object-storage');
const { detectMimeType, sendInlineFile } = require('../api-modules/inline-file');

test('optional cache loads once in process and reloads after invalidation', async () => {
    const key = `test:cache:${Date.now()}`;
    let loads = 0;
    const loader = async () => {
        loads += 1;
        return { loads };
    };

    assert.deepEqual(await cache.getOrLoad(key, 30, loader), { loads: 1 });
    assert.deepEqual(await cache.getOrLoad(key, 30, loader), { loads: 1 });
    await cache.invalidate(key);
    assert.deepEqual(await cache.getOrLoad(key, 30, loader), { loads: 2 });
});

test('object storage falls back to local files without provider credentials', async () => {
    const names = [
        'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET',
        'S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY',
        'R2_ACCOUNT_ID', 'R2_BUCKET', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'
    ];
    const previous = new Map(names.map(name => [name, process.env[name]]));
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'betki-storage-test-'));

    try {
        names.forEach(name => { delete process.env[name]; });
        const content = Buffer.from('local media fallback');
        const url = await storage.uploadBuffer(content, {
            filename: 'test-image.png',
            contentType: 'image/png',
            localDirectory: directory,
            localUrlPrefix: '/test-media'
        });
        assert.equal(url, '/test-media/test-image.png');
        const saved = await fs.readFile(path.join(directory, path.basename(decodeURIComponent(url))));
        assert.deepEqual(saved, content);
    } finally {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        await fs.rm(directory, { recursive: true, force: true });
    }
});

test('private S3 asset URLs are normalized to the same-origin object proxy', () => {
    const names = [
        'S3_ENDPOINT', 'S3_BUCKET', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY',
        'S3_REGION', 'S3_PUBLIC_BASE_URL', 'R2_PUBLIC_BASE_URL'
    ];
    const previous = new Map(names.map(name => [name, process.env[name]]));
    const filename = `site-logo-${'a'.repeat(64)}.png`;

    try {
        process.env.S3_ENDPOINT = 'https://storage.example.test';
        process.env.S3_BUCKET = 'public-assets';
        process.env.S3_ACCESS_KEY_ID = 'test-key';
        process.env.S3_SECRET_ACCESS_KEY = 'test-secret';
        delete process.env.S3_PUBLIC_BASE_URL;
        delete process.env.R2_PUBLIC_BASE_URL;

        assert.equal(
            storage.normalizePublicUrl(`https://storage.example.test/public-assets/site-branding/${filename}`),
            `/api/public-uploads?key=${encodeURIComponent(`site-branding/${filename}`)}`
        );
        assert.equal(
            storage.normalizePublicUrl(`https://cdn.example.test/site-branding/${filename}`),
            `https://cdn.example.test/site-branding/${filename}`
        );
    } finally {
        for (const [name, value] of previous) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    }
});

test('inline receipt responses use detected MIME, inline disposition, and private caching', () => {
    const headers = {};
    let responseBody;
    const response = {
        set(values) {
            Object.assign(headers, values);
            return this;
        },
        send(data) {
            responseBody = data;
            return this;
        }
    };
    const pdf = Buffer.from('%PDF-1.7 test');

    assert.equal(detectMimeType(pdf, 'image/png'), 'application/pdf');
    sendInlineFile(response, null, pdf);
    assert.equal(headers['Content-Type'], 'application/pdf');
    assert.equal(headers['Content-Disposition'], 'inline');
    assert.equal(headers['Cache-Control'], 'private, no-store');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.deepEqual(responseBody, pdf);
});
