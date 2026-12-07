const sqlite3 = require('sqlite3');
const crypto = require('crypto');
const db = new sqlite3.Database('database/kasa_games.db');

const uname = 'direct_' + Date.now();
const phone = '+2519' + String(Date.now()).slice(-8);
const hashed = crypto.createHash('sha256').update('pass1234').digest('hex');

console.log('Testing username check...');
db.get('SELECT id FROM users WHERE username = ?', [uname], (e1, r1) => {
  console.log('  username check:', e1 ? e1.message : 'ok, exists=' + !!r1);
  db.get('SELECT id FROM users WHERE phone = ?', [phone], (e2, r2) => {
    console.log('  phone check:', e2 ? e2.message : 'ok, exists=' + !!r2);
    const q = `INSERT INTO users (fullname, username, phone, email, password, balance, role, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`;
    db.run(q, ['Direct', uname, phone, 'd@x.com', hashed, 5, 'marketer', 'active'], function (e3) {
      console.log('  INSERT:', e3 ? e3.message : 'ok, id=' + this.lastID);
      const id = this && this.lastID;
      db.get('SELECT id, username, role, status FROM users WHERE id = ?', [id], (e4, r4) => {
        console.log('  verify row:', JSON.stringify(r4));
        db.run('DELETE FROM users WHERE id = ?', [id], function (e5) {
          console.log('  cleanup delete:', e5 ? e5.message : 'ok, changes=' + this.changes);
          db.close();
        });
      });
    });
  });
});
