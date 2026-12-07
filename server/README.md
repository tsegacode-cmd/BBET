# Kasa Games Backend Server

SQLite-based backend server for Kasa Games platform with user authentication and fund management.

## Root Portal Login Credentials

Access the root portal at `/root/portal/`

| Username | Password | Role |
|---|---|---|
| `admin` | `Admin@2024!` | Admin |
| `root` | `Root@2024!` | Root |
| `superadmin` | `SuperAdmin@2024!` | Super Admin |
| `tsega` | `Tsega@2024!` | Owner |
| `kasagames` | `KasaGames@2024!` | Platform |

> **Note:** Keep these credentials private. Do not share this file publicly.

## Features

- ✅ User registration with automatic initial fund allocation
- ✅ User authentication (login/logout)
- ✅ SQLite database (no MySQL/PHP required)
- ✅ Admin fund management (charge/deduct)
- ✅ Transaction history tracking
- ✅ Initial fund settings (configurable welcome bonus)

## Installation

### 1. Install Node.js
Download and install Node.js from https://nodejs.org/ (v16 or higher)

### 2. Install Dependencies
```bash
cd server
npm install
```

### 3. Start the Server
```bash
npm start
```

Or for development with auto-reload:
```bash
npm run dev
```

The server will start on `http://localhost:3000`

## Database

The SQLite database (`kasa_games.db`) will be created automatically on first run with the following tables:

- **users** - User accounts with balance
- **settings** - System settings (initial fund configuration)
- **transactions** - All balance transactions
- **fund_operations** - Admin charge/deduct operations

## API Endpoints

### Authentication

#### POST /api/auth/signup
Create new user account
```json
{
  "fullname": "John Doe",
  "username": "johndoe",
  "phone": "0912345678",
  "password": "password123"
}
```

#### POST /api/auth/login
Login user
```json
{
  "username": "johndoe",
  "password": "password123"
}
```

#### GET /api/auth/user/:userId
Get user details

### Admin - Fund Management

#### GET /api/admin/initial-fund-settings
Get current initial fund settings

#### POST /api/admin/initial-fund-settings
Update initial fund settings
```json
{
  "enabled": true,
  "amount": 10000
}
```

#### POST /api/admin/charge-funds
Add funds to user
```json
{
  "userId": 1,
  "amount": 500,
  "reason": "Bonus",
  "adminUsername": "admin"
}
```

#### POST /api/admin/deduct-funds
Remove funds from user
```json
{
  "userId": 1,
  "amount": 100,
  "reason": "Penalty",
  "adminUsername": "admin"
}
```

#### GET /api/admin/users
Get all users

#### GET /api/admin/fund-operations
Get fund operation history

## Frontend Integration

Update your frontend API calls to use:
```javascript
const API_URL = 'http://localhost:3000';

// Example: Signup
fetch(`${API_URL}/api/auth/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
        fullname: 'John Doe',
        username: 'johndoe',
        phone: '0912345678',
        password: 'password123'
    })
})
.then(res => res.json())
.then(data => console.log(data));
```

## Configuration

Edit `database.js` to customize:
- Database file location
- Default initial fund amount
- Table schemas

## Production Deployment

For production:
1. Set environment variables
2. Use process manager (PM2)
3. Set up reverse proxy (nginx)
4. Enable HTTPS

```bash
# Install PM2
npm install -g pm2

# Start with PM2
pm2 start server.js --name kasa-games

# Save PM2 configuration
pm2 save

# Set PM2 to start on boot
pm2 startup
```

## Troubleshooting

**Port already in use:**
```bash
# Change PORT in server.js or set environment variable
PORT=3001 npm start
```

**Database locked:**
- Close all connections to the database
- Restart the server

**Module not found:**
```bash
# Reinstall dependencies
rm -rf node_modules
npm install
```

## Support

For issues or questions, check the main project documentation.
