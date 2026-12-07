const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('database/kasa_games.db');
const crypto = require('crypto');

// Simulate POST /api/admin/users insert (same as server.js)
const hashed = crypto.createHash('sha256').update('test1234').digest('hex');
const query = `INSERT INTO users (fullname, username, phone, email, password, balance, role, status, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`;
db.run(query, ['Test User', 'zz_test_user_del_me', '0900000000', '', hashed, 0, 'user', 'active'], function (err) {
  console.log('CREATE insert error:', err ? err.message : 'none');
  const createdId = this && this.lastID;

  // Now try delete like server.js does
  db.get('SELECT * FROM users WHERE id = ?', [createdId || 1], (e, row) => {
    console.log('SELECT row exists:', !!row);
    db.run('DELETE FROM users WHERE id = ?', [createdId || 1], function (e2) {
      console.log('DELETE error:', e2 ? e2.message : 'none', '| changes:', this.changes);
      db.get('SELECT * FROM users WHERE id = ?', [createdId || 1], (e3, r3) => {
        console.log('After delete, row still exists:', !!r3);
        db.close();
      });
    });
  });
});
