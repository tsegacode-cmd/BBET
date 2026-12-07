const http = require('http');
function req(method, path, body, cookie) {
  return new Promise((resolve) => {
    const start = Date.now();
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers['Cookie'] = cookie;
    const r = http.request({ host: '127.0.0.1', port: 3000, path, method, headers }, (res) => {
      let out = ''; res.on('data', c => out += c);
      res.on('end', () => resolve({ ms: Date.now() - start, status: res.statusCode, body: out.slice(0, 200) }));
    });
    r.on('error', e => resolve({ ms: Date.now() - start, status: 0, error: e.message }));
    if (data) r.write(data); r.end();
  });
}
(async () => {
  const login = await req('POST', '/api/admin/root-login', { username: 'admin', password: 'Admin@2024!' });
  const cookie = (login.setCookie || []).map(c => c.split(';')[0]).join('; ');
  console.log('GET list :', JSON.stringify(await req('GET', '/api/admin/users', null, cookie)));
  console.log('POST user:', JSON.stringify(await req('POST', '/api/admin/users', { fullname: 'X', username: 'probe_' + Date.now(), phone: '+2519' + Date.now(), email: 'x@x.com', password: 'pass1234', role: 'user', status: 'active' }, cookie)));
  console.log('DELETE 1 :', JSON.stringify(await req('DELETE', '/api/admin/users/999999', null, cookie)));
})();
