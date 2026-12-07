const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('database/kasa_games.db');
db.run('PRAGMA wal_checkpoint(TRUNCATE)', (e) => {
  console.log('checkpoint:', e ? e.message : 'ok');
  db.get('SELECT COUNT(*) AS n FROM users', (e2, r) => {
    console.log('users count:', e2 ? e2.message : r.n);
    db.get("SELECT COUNT(*) AS n FROM users WHERE role IS NULL", (e3, r3) => {
      console.log('users with NULL role:', e3 ? e3.message : r3.n);
      db.close();
    });
  });
});
