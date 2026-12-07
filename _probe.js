const http = require('http');
function call(method, url, body, cookie) {
  return new Promise(function (resolve) {
    const start = Date.now();
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const r = http.request({ host: '127.0.0.1', port: 3000, path: url, method: method, headers: headers }, function (res) {
      let out = '';
      res.on('data', function (c) { out += c; });
      res.on('end', function () { resolve({ ms: Date.now() - start, status: res.statusCode, body: out.slice(0, 150) }); });
    });
    r.on('error', function (e) { resolve({ ms: Date.now() - start, status: 0, error: e.message }); });
    if (data) { r.write(data); }
    r.end();
  });
}
(async function () {
  const login = await call('POST', '/api/admin/root-login', { username: 'admin', password: 'Admin@2024!' });
  const cookie = (login.setCookie || []).map(function (c) { return c.split(';')[0]; }).join('; ');
  console.log('GET list #1:', JSON.stringify(await call('GET', '/api/admin/users', null, cookie)));
  console.log('GET list #2:', JSON.stringify(await call('GET', '/api/admin/users', null, cookie)));
  console.log('GET list #3:', JSON.stringify(await call('GET', '/api/admin/users', null, cookie)));
})();
