const http = require('http');

let cookieJar = '';

function request(method, path, body) {
    return new Promise((resolve, reject) => {
        const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
        if (cookieJar) headers.cookie = cookieJar;
        const req = http.request({ hostname: 'localhost', port: 3000, path, method, headers }, (res) => {
            let data = '';
            res.on('data', (chunk) => data += chunk);
            res.on('end', () => {
                if (res.headers['set-cookie']) {
                    cookieJar = res.headers['set-cookie'].join('; ');
                }
                resolve({ status: res.statusCode, headers: res.headers, body: data });
            });
        });
        req.on('error', reject);
        if (body) req.write(JSON.stringify(body));
        req.end();
    });
}

(async () => {
    const login = await request('POST', '/api/admin/root-login', { username: 'admin', password: 'Admin@2024!' });
    console.log('LOGIN:', login.status, cookieJar ? 'cookie yes' : 'cookie no');

    // POST create a user, then PUT, then DELETE (all with cookie)
    const now = Date.now();
    const create = await request('POST', '/api/admin/users', {
        fullname: `Test User ${now}`, username: `tuser${now}`, phone: `09000000${now % 10000}`, role: 'user', status: 'active', balance: 0
    });
    console.log('CREATE STATUS:', create.status, '| BODY:', create.body);

    const getAfter = await request('GET', '/api/admin/users');
    const created = JSON.parse(getAfter.body).users || []
        .find(u => u.username === `tuser${now}`);
    console.log('CREATED ID:', created ? created.id : 'NOT CREATED');

    const put = await request('PUT', '/api/admin/users/' + (created?.id || 99999), { username: `tuser${now}`, phone: `09000000${now % 10000}`, role: 'user', status: 'active' });
    console.log('PUT STATUS:', put.status, '| BODY:', put.body);

    const del = await request('DELETE', '/api/admin/users/' + (created?.id || 99999));
    console.log('DELETE STATUS:', del.status, '| BODY:', del.body);

    const check = await request('GET', '/api/admin/users');
    const still = JSON.parse(check.body).users || []
        .find(u => u.username === `tuser${now}`);
    console.log('EXISTS AFTER DEL:', still ? 'YES' : 'NO');
})().catch((e) => { console.error('FATAL:', e); process.exit(1); });
