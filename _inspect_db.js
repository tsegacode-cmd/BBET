const sqlite3 = require('sqlite3');
const db = new sqlite3.Database('database/kasa_games.db');
db.serialize(() => {
  db.all('PRAGMA table_info(users)', [], (e, r) => {
    if (e) return console.log('ERR users:', e.message);
    console.log('USERS COLUMNS:');
    r.forEach(c => console.log(' -', c.name, c.type));
  });
  db.all("SELECT name FROM sqlite_master WHERE type='table'", [], (e2, t) => {
    if (e2) return console.log('ERR tables:', e2.message);
    console.log('TABLES:', t.map(x => x.name).join(', '));
  });
  db.all("SELECT name, sql FROM sqlite_master WHERE type='table' AND sql LIKE '%users%'", [], (e3, t3) => {
    t3.forEach(x => { console.log('\n--- ' + x.name + ' ---'); console.log(x.sql); });
    db.close();
  });
});
