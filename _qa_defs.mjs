import fs from 'node:fs';

const src = fs.readFileSync('c:/tsega webapp project/selam games/root/portal/dashboard/dashboard.js', 'utf8');

// Pull the definitions block out of somOpenMatchOddsModal and evaluate it with a
// stub `match`, exactly as the shipped code builds it.
const startMarker = "    // -------- Market pick builders --------";
const endMarker = "    const knownMarkets = new Set(";
const start = src.indexOf(startMarker);
const end = src.indexOf(endMarker, start);
if (start < 0 || end < 0) { console.log('MARKER NOT FOUND', { start, end }); process.exit(1); }

const block = src.slice(start, end);
const match = { home_team_name: 'Arsenal', away_team_name: 'Chelsea' };
const definitions = eval('(function(match){ ' + block + ' return definitions; })')(match);

const byKey = {};
definitions.forEach(d => { byKey[d.key] = d; });
console.log('TABS:', definitions.map(d => d.key + '(' + d.picks.length + ')').join(', '));

// Uniqueness of pick keys per market.
let dupes = [];
definitions.forEach(d => {
  const seen = new Set();
  d.picks.forEach(p => { if (seen.has(p[0])) dupes.push(d.key + ':' + p[0]); seen.add(p[0]); });
});
console.log('DUPLICATE PICK KEYS:', dupes.length ? dupes : 'none');

const has = (k, key) => (byKey[k]?.picks || []).some(p => p[0] === key);
const label = (k, key) => (byKey[k]?.picks || []).find(p => p[0] === key)?.[1];

console.log('--- Correct Score ---');
console.log('count', byKey.score.picks.length);
console.log('has 0-7:', has('score', '0-7'), label('score', '0-7'));
console.log('has 7-0:', has('score', '7-0'), label('score', '7-0'));
console.log('has 7-7:', has('score', '7-7'), label('score', '7-7'));
console.log('has 0-1:', has('score', '0-1'), label('score', '0-1'));

console.log('--- Total Goals ---');
console.log('count', byKey.goals.picks.length);
console.log('has OVER 7.5:', has('goals', 'O7.5'));
console.log('has UNDER 0.5:', has('goals', 'U0.5'));
console.log('has EXACTLY 7:', has('goals', 'EX7'), label('goals', 'EX7'));
console.log('has 8+:', has('goals', 'EX8+'), label('goals', 'EX8+'));

console.log('--- Combo DC + Total ---');
console.log('count', byKey.combo.picks.length);
console.log('has X2 + OVER 3.5:', has('combo', 'X2O3.5'), label('combo', 'X2O3.5'));

console.log('--- More ---');
console.log('count', byKey.more.picks.length);
console.log('handicap HOME -1.5:', has('more', 'H-1.5'), label('more', 'H-1.5'));
console.log('half time draw:', has('more', 'HTX'), label('more', 'HTX'));
console.log('HT/FT Home/Home:', has('more', 'HTFT1'));
console.log('HT over 1.5:', has('more', 'HTO1.5'));
console.log('draw no bet home:', has('more', 'DNB1'));

console.log('--- Sanity ---');
const totalPicks = definitions.reduce((n, d) => n + d.picks.length, 0);
console.log('total picks across all markets:', totalPicks);
console.log('all labels non-empty:', definitions.every(d => d.picks.every(p => typeof p[1] === 'string' && p[1].length > 0)));
console.log('all keys non-empty:', definitions.every(d => d.picks.every(p => p[0] && String(p[0]).length > 0)));
