const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const root = path.join(__dirname, '..');
const serverSource = fs.readFileSync(path.join(root, 'server.js'), 'utf8');

test('admin can authenticate through either root or staff portal', () => {
    const rolesStart = serverSource.indexOf('const ROOT_ADMIN_ROLES =');
    const rolesEnd = serverSource.indexOf('\nconst ROOT_STAFF_MANAGEMENT_ROLE_LIST', rolesStart);
    assert.ok(rolesStart >= 0 && rolesEnd > rolesStart);

    const roleAccess = vm.runInNewContext(
        `${serverSource.slice(rolesStart, rolesEnd)}
        ({
            rootAdmin: ROOT_PORTAL_ROLES.has('admin'),
            staffAdmin: STAFF_PORTAL_ROLES.has('admin'),
            staffSuperroot: STAFF_PORTAL_ROLES.has('superroot'),
            staffOwner: STAFF_PORTAL_ROLES.has('owner')
        })`
    );
    assert.deepEqual({ ...roleAccess }, {
        rootAdmin: true,
        staffAdmin: true,
        staffSuperroot: false,
        staffOwner: false
    });
});

test('Bingo room pages omit the global footer and card-shop section', () => {
    for (const page of ['bingo', 'speed-bingo', 'spinwin']) {
        const html = fs.readFileSync(path.join(root, page, 'index.html'), 'utf8');
        assert.doesNotMatch(html, /data-site-responsible-footer-host|id="siteResponsiblePlayFooter"/);
        assert.match(html, /\/public\/js\/site-settings\.js/);
        assert.doesNotMatch(html, /<section class="manual-card-shop-section"|Shop Bingo Game Play|Manual (?:Speed )?Bingo Cards/);
    }

    const settingsScript = fs.readFileSync(path.join(root, 'public', 'js', 'site-settings.js'), 'utf8');
    assert.match(settingsScript, /document\.body\.classList\.contains\('game-room-list-page'\)/);
});
