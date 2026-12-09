const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('sports booking transactions expose the PostgreSQL query client to stake charging', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
    assert.match(server, /query:\s*\(sql, params = \[\]\)\s*=> tx\.query\(sql, params\)/);
    assert.match(server, /await chargeGameStake\(tx, user\.id, stake\)/);
});

test('multiple-share copy click does not pass its PointerEvent as the success text', () => {
    const shareScript = fs.readFileSync(
        path.join(__dirname, '..', 'home', 'sport-highlights.js'),
        'utf8'
    );
    assert.match(
        shareScript,
        /shareCopyButton\.addEventListener\('click', function \(\) \{\s*copyShareLink\(\);\s*\}\);/
    );
});
