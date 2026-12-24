const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('embedded game room bottom menus render above the iframe', () => {
    const css = fs.readFileSync(
        path.join(__dirname, '..', 'public', 'css', 'site-shell.css'),
        'utf8'
    );
    const rootCss = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

    assert.match(
        css,
        /body\.embedded-game-room-route \.site-bottom-nav,[\s\S]*?body\.embedded-game-room-route\.site-games-menu-open \.site-bottom-nav\s*\{\s*z-index:\s*120101;\s*\}/
    );
    assert.match(
        rootCss,
        /body\.embedded-game-room-route #app-content\s*\{[\s\S]*?z-index:\s*120100;/
    );
});
