const fs = require('fs');
const path = require('path');
const dbPath = path.join(__dirname, 'kasa_games_db.json');
let database = JSON.parse(fs.readFileSync(dbPath, 'utf8'));

console.log('Matches status:');
database.sport_matches.slice(0, 15).forEach(m => {
    console.log('  ' + m.id + ': ' + m.home_team_code + ' vs ' + m.away_team_code + ' - ' + m.status + ' (' + m.home_score + '-' + m.away_score + ') winner:' + m.winner);
});

console.log('\nLive events count:', database.sport_live_events?.length || 0);
console.log('Results count:', database.sport_results?.length || 0);
console.log('Bets count:', database.sport_bets?.length || 0);