const http = require('http');

// First login to get cookie
const postData = JSON.stringify({
  username: 'admin',
  password: 'Admin@2024!'
});

const loginOptions = {
  hostname: 'localhost',
  port: 3000,
  path: '/api/admin/root-login',
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(postData)
  }
};

const loginReq = http.request(loginOptions, (res) => {
  let data = '';
  res.on('data', (chunk) => { data += chunk; });
  res.on('end', () => {
    console.log('LOGIN RESPONSE:', data);
    
    // Extract cookie
    const cookies = res.headers['set-cookie'];
    console.log('COOKIES:', cookies);
    
    if (cookies) {
      const cookie = cookies[0].split(';')[0];
      
      // Test matches API
      const matchOptions = {
        hostname: 'localhost',
        port: 3000,
        path: '/api/sport-own-manage/matches',
        method: 'GET',
        headers: { 'Cookie': cookie },
        timeout: 30000
      };
      
      const matchReq = http.request(matchOptions, (res2) => {
        console.log(`\nMATCHES API STATUS: ${res2.statusCode}`);
        let matchData = '';
        res2.on('data', (chunk) => { matchData += chunk; });
        res2.on('end', () => {
          console.log('MATCHES RESPONSE:', matchData.substring(0, 1000));
        });
      });
      
      matchReq.on('error', (e) => { console.error(`matches error: ${e.message}`); });
      matchReq.on('timeout', () => { console.error('Matches timeout'); matchReq.destroy(); });
      matchReq.setTimeout(30000);
      matchReq.end();
    }
  });
});

loginReq.on('error', (e) => {
  console.error(`problem with request: ${e.message}`);
});

loginReq.write(postData);
loginReq.end();