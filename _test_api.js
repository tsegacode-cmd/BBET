// Reproduce create + delete against the running server on :3000
const http = require('http');

function req(method, path, body, cookie) {
  return new Promise((resolve) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers['Cookie'] = cookie;
    const r = http.request({ host: '127.0.0.1', port: 3000, path, method, headers }, (res) => {
      let out = '';
      res.on('data', c => out += c);
      res.on('end', () => resolve({ status: res.statusCode, setCookie: res.headers['set-cookie'], body: out }));
    });
    r.on('error', e => resolve({ status: 0, error: e.message }));
    if (data) r.write(data);
    r.end();
  });
}

(async () => {
  const login = await req('POST', '/api/admin/root-login', { username: 'admin', password: 'Admin@2024!' });
  console.log('LOGIN:', login.status, login.body);
  const cookie = (login.setCookie || []).map(c => c.split(';')[0]).join('; ');

  const list = await req('GET', '/api/admin/users', null, cookie);
  console.log('LIST:', list.status, list.body.slice(0, 300));

  const create = await req('POST', '/api/admin/users', {
    fullname: 'Test User', username: 'testuser_' + Date.now(), phone: '09' + Date.now(),
    email: 't@t.com', password: 'pass1234', balance: 0, role: 'user', status: 'active'
  }, cookie);
  console.log('CREATE:', create.status, create.body);

  // delete id 999999 (should be 404) and id 2 if exists
  const del = await req('DELETE', '/api/admin/users/999999', null, cookie);
  console.log('DELETE 999999:', del.status, del.body);
})();
