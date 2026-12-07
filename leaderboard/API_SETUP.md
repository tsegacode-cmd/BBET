# Leaderboard API Setup

## Overview

The leaderboard now fetches real data from your database/API instead of using sample data.

---

## API Endpoints Required

### 1. Get 20 ETB Leaderboard
```
GET /api/leaderboard/20
```

**Response Format:**
```json
[
    {
        "rank": 1,
        "username": "champion_player",
        "wins": 156,
        "games": 200,
        "winRate": 78
    },
    {
        "rank": 2,
        "username": "lucky_winner",
        "wins": 142,
        "games": 195,
        "winRate": 73
    }
    // ... up to 10 players
]
```

### 2. Get 100 ETB Leaderboard
```
GET /api/leaderboard/100
```

**Response Format:** Same as above

---

## Database Query Example

### SQL Query for Leaderboard:
```sql
SELECT 
    ROW_NUMBER() OVER (ORDER BY wins DESC) as rank,
    username,
    wins,
    games,
    ROUND((wins * 100.0 / games), 0) as winRate
FROM (
    SELECT 
        u.username,
        COUNT(CASE WHEN g.winner_id = u.id THEN 1 END) as wins,
        COUNT(g.id) as games
    FROM users u
    LEFT JOIN game_sessions g ON g.player_id = u.id
    WHERE g.stake = 20  -- or 100 for the other leaderboard
        AND g.created_at >= DATE('now', 'start of day')  -- Today only
    GROUP BY u.id, u.username
    HAVING games > 0
    ORDER BY wins DESC
    LIMIT 10
) as leaderboard_data;
```

---

## Node.js/Express Example

```javascript
const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const app = express();

// Database connection
const db = new sqlite3.Database('./database/kasagames.db');

// Get 20 ETB Leaderboard
app.get('/api/leaderboard/20', (req, res) => {
    const query = `
        SELECT 
            ROW_NUMBER() OVER (ORDER BY wins DESC) as rank,
            username,
            wins,
            games,
            ROUND((wins * 100.0 / games), 0) as winRate
        FROM (
            SELECT 
                u.username,
                COUNT(CASE WHEN g.winner_id = u.id THEN 1 END) as wins,
                COUNT(g.id) as games
            FROM users u
            LEFT JOIN game_sessions g ON g.player_id = u.id
            WHERE g.stake = 20
                AND DATE(g.created_at) = DATE('now')
            GROUP BY u.id, u.username
            HAVING games > 0
            ORDER BY wins DESC
            LIMIT 10
        )
    `;
    
    db.all(query, [], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

// Get 100 ETB Leaderboard
app.get('/api/leaderboard/100', (req, res) => {
    const query = `
        SELECT 
            ROW_NUMBER() OVER (ORDER BY wins DESC) as rank,
            username,
            wins,
            games,
            ROUND((wins * 100.0 / games), 0) as winRate
        FROM (
            SELECT 
                u.username,
                COUNT(CASE WHEN g.winner_id = u.id THEN 1 END) as wins,
                COUNT(g.id) as games
            FROM users u
            LEFT JOIN game_sessions g ON g.player_id = u.id
            WHERE g.stake = 100
                AND DATE(g.created_at) = DATE('now')
            GROUP BY u.id, u.username
            HAVING games > 0
            ORDER BY wins DESC
            LIMIT 10
        )
    `;
    
    db.all(query, [], (err, rows) => {
        if (err) {
            console.error(err);
            return res.status(500).json({ error: 'Database error' });
        }
        res.json(rows);
    });
});

app.listen(3000, () => {
    console.log('API server running on port 3000');
});
```

---

## How It Works

1. **Page loads** → Calls `fetchLeaderboardData()`
2. **Fetches from API** → `GET /api/leaderboard/20` and `/api/leaderboard/100`
3. **If API fails** → Uses sample data as fallback
4. **Auto-updates** → Fetches fresh data every 30 seconds
5. **Displays data** → Renders leaderboards with real player data

---

## Configuration

Change the API endpoint in `leaderboard.js`:

```javascript
const API_BASE_URL = '/api/leaderboard'; // Your API URL
```

For external API:
```javascript
const API_BASE_URL = 'https://yourdomain.com/api/leaderboard';
```

---

## Testing

### Test with sample data:
1. Open page without API → Uses fallback sample data
2. Check console for error messages

### Test with real API:
1. Set up API endpoints
2. Open page → Should fetch from API
3. Check console: "✅ 20 ETB leaderboard loaded: 10 players"
4. Wait 30 seconds → Should auto-update

---

## Database Schema Required

### Users Table:
```sql
CREATE TABLE users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    email TEXT,
    phone TEXT,
    balance REAL DEFAULT 0,
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
```

### Game Sessions Table:
```sql
CREATE TABLE game_sessions (
    id INTEGER PRIMARY KEY,
    player_id INTEGER NOT NULL,
    winner_id INTEGER,
    stake INTEGER NOT NULL,  -- 20 or 100
    room_id INTEGER,
    status TEXT DEFAULT 'completed',
    created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (player_id) REFERENCES users(id),
    FOREIGN KEY (winner_id) REFERENCES users(id)
);
```

---

## Features

✅ Fetches real data from API/database
✅ Fallback to sample data if API fails
✅ Auto-updates every 30 seconds
✅ Separate endpoints for 20 ETB and 100 ETB
✅ Daily reset at midnight
✅ Top 10 players by wins
✅ Calculates win rate automatically
✅ Error handling and logging

---

## Next Steps

1. Create API endpoints in your backend
2. Connect to your database
3. Update `API_BASE_URL` in leaderboard.js
4. Test the endpoints
5. Deploy and monitor

---

## Troubleshooting

**Problem:** Leaderboard shows sample data
- **Solution:** Check API endpoint URL, verify API is running

**Problem:** CORS error
- **Solution:** Add CORS headers to API:
```javascript
app.use((req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    next();
});
```

**Problem:** Data not updating
- **Solution:** Check console for errors, verify API returns correct format

---

## Complete!

The leaderboard is now configured to fetch real data from your database/API!
