const http = require('http');

function call(method, url, body, cookie) {
  return new Promise(function (resolve) {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const r = http.request({ host: '127.0.0.1', port: 3000, path: url, method: method, headers: headers }, function (res) {
      let out = '';
      res.on('data', function (c) { out += c; });
      res.on('end', function () { resolve({ status: res.statusCode, body: out, setCookie: res.headers['set-cookie'] }); });
    });
    r.on('error', function (e) { resolve({ status: 0, error: e.message }); });
    if (data) { r.write(data); }
    r.end();
  });
}

(async function () {
  const login = await call('POST', '/api/admin/root-login', { username: 'admin', password: 'Admin@2024!' });
  console.log('1) LOGIN:', login.status, login.body);
  const cookie = (login.setCookie || []).map(function (c) { return c.split(';')[0]; }).join('; ');

  const uname = 'e2e_user_' + Date.now();
  const phone = '+2519' + String(Date.now()).slice(-8);
  const create = await call('POST', '/api/admin/users', {
    fullname: 'E2E User', username: uname, phone: phone, email: 'e2e@x.com',
    password: 'pass1234', balance: 123, role: 'marketer', status: 'active'
  }, cookie);
  console.log('2) CREATE:', create.status, create.body);

  let newId = null;
  try { newId = JSON.parse(create.body).user.id; } catch (e) { }

  const list1 = await call('GET', '/api/admin/users', null, cookie);
  console.log('3) LIST has new user:', list1.body.indexOf(uname) !== -1);

  if (newId) {
    const del = await call('DELETE', '/api/admin/users/' + newId, null, cookie);
    console.log('4) DELETE:', del.status, del.body);
    const list2 = await call('GET', '/api/admin/users', null, cookie);
    console.log('5) LIST still has user:', list2.body.indexOf(uname) !== -1);
  }
})();
