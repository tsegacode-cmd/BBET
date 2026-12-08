# BETKI BET ETHIOPIA - Gaming Platform

Online gaming platform with multiplayer support for Spin Win, Bingo, Speed Bingo, and Keshkesh.

## Quick Start

```bash
# Install dependencies
npm install

# Create the PostgreSQL schema and seed data (run once per database)
npm run init-db

# Start server
npm start
```

Set `DATABASE_URL` in `.env` to the PostgreSQL connection string before
initializing or starting the server. The live server and game booking flows
use PostgreSQL; runtime modules also initialize their own tables as needed.
This project does not use a SQLite database at runtime.

## Telegram sign-in and Mini App

The browser Telegram Login Widget signs in an existing linked user or creates
a Telegram-linked account, sends its generated password privately, and offers
the user an optional phone-contact button. To
enable Mini App contact-based sign-up and browser QR sign-in, configure the
bot username and token in Root > Account Configuration > Telegram Hook, set
the bot's Main Mini App URL or menu button to this site's root URL, and configure a public HTTPS
`PUBLIC_BASE_URL`. Set `ACCOUNT_AUTH_ENCRYPTION_KEY` to a random value of at
least 32 characters so bot credentials and temporary account-password
delivery can be encrypted.

After saving the Telegram settings, use **Configure Mini App Contact Webhook**
in the Telegram Hook panel. This action preserves unrelated existing bot
webhook updates and adds `message` and `callback_query` support. Opening the
Mini App verifies Telegram `initData` on the server and automatically signs
in an existing linked account. New users are prompted to share their own
contact; the bot's `/start` command also offers a `request_contact` button.
New accounts get a random readable password (stored as a bcrypt hash) and
receive their username, phone, and password in a private bot message. Existing
accounts matched by phone are linked without changing their password.
Contact-signup replies remove the contact keyboard and include **🎮 Play / Open
WebApp** and **🔑 Change Password** buttons. Users can also send
`/changepassword`. Password changes require a 6–256 character password within
five minutes; the bot attempts to delete the password message after updating
the bcrypt hash. Browser username/phone-and-password login remains available.
Browser QR sign-in expires after five minutes and requires approval in the
Mini App.

## Vercel API deployment

The root `api/` directory contains one serverless entrypoint. Express routes and
shared API modules are loaded from `api-modules/` through that function.
Vercel's serverless function does not provide the persistent Socket.IO
connections or in-memory game timers used by the standalone Node server.
Confirmed payment-request receipt images are retained for 15 days. The
standalone Node server checks for expired images hourly; Vercel runs the
configured daily cron at 02:00 UTC. Set a private `CRON_SECRET` environment
variable in Vercel so the scheduled cleanup endpoint can authenticate. Cleanup
clears only receipt image data; request and payment history remains.

## Optional Redis and media storage

Redis is used only as a short-lived cache for public promotions, banner slides,
and site settings. PostgreSQL remains authoritative for wallet balances, bets,
and settlement. Redis can be configured with `REDIS_URL` or with
`REDIS_HOST`/`REDIS_PORT` (and optionally `REDIS_PASSWORD`). If Redis is
unconfigured or unavailable, requests continue using the process-local cache
and PostgreSQL.

Logo, favicon, and banner-video uploads use Cloudinary when
`CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, and `CLOUDINARY_API_SECRET` are
set. Otherwise, a complete S3-compatible configuration can be used via
`S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and
`S3_REGION`. Cloudflare R2 can use those same S3 variables (`S3_REGION=auto`)
or the `R2_ACCOUNT_ID`, `R2_BUCKET`, `R2_ACCESS_KEY_ID`, and
`R2_SECRET_ACCESS_KEY` aliases. Set `S3_PUBLIC_BASE_URL` or
`R2_PUBLIC_BASE_URL` when the bucket is served from a custom public domain.
Without a public base URL, S3/R2 assets are served through the app's public
upload endpoint, so the object bucket does not need public-read access. If no
provider is configured, or an external upload fails, files are saved under the
existing local `media` directories.

Manual Pay deposit proof images are stored in PostgreSQL and served inline from
`/api/requests/:id/receipt` to authorized Root and Staff Finance sessions.

## Cashier Red Keno silent printing

Set the cashier computer's default printer, then run `START.bat`. It starts the
server and opens Cashier Red Keno in Chrome with `--kiosk-printing`. Pressing
PRINT books the slips and sends the ticket to that default printer without a
print dialog. The printed numbers are cleared from the open slip after the
browser's print request completes; booked tickets remain available to reprint.

Silent printing works only in the Chrome instance launched by `START.bat`.
Opening the cashier page in an already-running browser may show the normal
print dialog instead.

Red Keno's draw schedule is server-owned: the server creates all 20 numbers,
settles booked tickets, and advances the timer without requiring the cashier
page to stay open. The cashier page animates the stored draw when it is open,
and the display can reconnect to the current server schedule and draw history.
The timer resets to 60 seconds by default, blinks during its final 10 seconds,
and plays a short sound for each called number when sound is enabled.

Cashier Spin Win rounds and settlements, plus Virtual Football round generation
and ticket results, are also maintained by the server while cashier pages are
closed. Their displayed clocks are synchronized from server round timestamps.

A print request can include one or more sub-slips on a single paper ticket.
Each paper has one 19-digit ticket number and Code 39 barcode; checking or
redeeming that number covers every sub-slip on the paper. Reprints keep the
same ticket number. The printed ticket includes the draw, shop, cashier,
location, print time, each slip's numbers, odds, stake and possible win, plus
combined odds, stake and possible win, a ticket-check QR code, and
responsible-play and validity information. The cashier slip panel provides
five tabs for selecting and adding sub-slips.

The printed Code 39 barcode encodes the same 19-digit paper ticket number
shown below it. A barcode scanner that supports Code 39 can scan the number
directly; ticket checking and cashier redemption also normalize Code 39
start/stop asterisks, Code 39 AIM prefixes, and a valid appended check digit.

### Slot Machine Casino

Players open **Slot Machine Casino** from the home game list or the Games menu.
The responsive game uses five reels, three rows, and a clearly marked center
payline. Stakes are debited and outcomes and payouts are settled server-side;
each spin is recorded in the shared bet analysis and a separate wallet ledger.
Root administrators can set the target RTP and matching profit margin under
**Game & RTP Profit**, enable or hide the game under its game-control tab, and configure stake or daily-loss caps
in the game risk-limits panel. RTP is a long-run target and does not guarantee
an individual player's results.

## Access URLs

### Local Development
- **Website**: http://localhost:3000
- **Admin Portal**: http://localhost:3000/root/portal/index.html
- **API**: http://localhost:3000/api/promotions

### Mobile Access (Same WiFi)
- **Website**: http://192.168.137.46:3000
- **Admin Portal**: http://192.168.137.46:3000/root/portal/index.html
- **Lucky Page**: http://192.168.137.46:3000/pages/lucky/lucky.html

## Root Admin Login

Root admin accounts are configured on the server and are not stored in browser
JavaScript. Set `ROOT_ADMIN_CREDENTIALS` in `.env` to a JSON object keyed by
username. Each account needs a password and one of these roles: `superroot`,
`admin`, `owner`, `marketer`, `finance`, `finisher`, `it`, `auditor`,
`support`, `viewer`, `sportsbook`, or `moderator`. Owner accounts can sign in
through the Root Portal.

```env
ROOT_ADMIN_CREDENTIALS='{"admin":{"password":"replace-with-a-long-unique-password","role":"admin"}}'
```

Restart the server after changing credentials. Sign-in creates a 24-hour,
HTTP-only, same-site cookie for protected admin APIs. Do not commit real
credentials to source control.

**Login URL**: http://localhost:3000/root/portal/index.html  
**Dashboard**: http://localhost:3000/root/portal/dashboard/index.html

## Mobile Setup

1. Connect mobile device to **same WiFi network**
2. Open browser and navigate to: `http://192.168.137.46:3000`
3. If blocked, allow Node.js through Windows Firewall:

```powershell
# Run PowerShell as Administrator
New-NetFirewallRule -DisplayName "Node.js Server" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
```

## Features

- **Multiplayer Games**: Spin Win, Bingo, Speed Bingo, Keshkesh
- **Real-time Socket.IO** synchronization
- **User Authentication** (signup/login with phone)
- **Admin Dashboard** for user management, fund operations, promotions
- **Free Spin Bonus** with activity-based eligibility, weighted slot/wheel segments, and wallet rewards
- **Slot Machine Casino** with server-settled spins, wallet accounting, recent spin history, and root-admin RTP/profit and risk controls
- **Sport Own Match** online fixture search and score approval from ESPN; approved scores remain separate from manual bet settlement
- **Leaderboard** system with configurable settings
- **Deposit/Withdrawal** requests with OTP verification
- **PostgreSQL Database** with schema initialization and transactional wallet operations

### Free Spin Bonus

Root admins can open **Bonus Management → Free Spin** to enable the bonus, choose a slot-machine or prize-wheel display, and set spin-earning thresholds for game play, winnings, completed deposits, and gift claims. Each weighted prize segment can award multiple balance, bonus, coin, ticket, wallet-spin, or free-spin rewards. Players access the game from the **Bonus** menu; eligibility and prize settlement are verified and recorded server-side.

## Project Structure

```
selam games/
├── server.js              # Main server entry point
├── package.json           # Dependencies & scripts
├── database/              # PostgreSQL connection, schema & seed data
├── root/portal/           # Admin dashboard
├── home/                  # Home page
├── spinwin/               # Spin Win game
├── lucky/                 # Lucky games
├── fast-keno/             # Fast Keno game
├── fund/                  # Fund management
├── leaderboard/           # Leaderboard system
├── media/                 # Images & assets
└── *.html                 # Various game pages
```

## Scripts

| Command | Description |
|---------|-------------|
| `npm start` | Start production server |
| `npm run dev` | Start with nodemon (auto-reload) |
| `npm run init-db` | Create the PostgreSQL schema and apply seed data |
| `npm run reset-db` | Re-run the initializer; does not delete existing database data |

## Tech Stack

- **Backend**: Node.js, Express, Socket.IO
- **Database**: PostgreSQL (`pg`)
- **Auth**: bcrypt, jsonwebtoken
- **Real-time**: Socket.IO
- **Frontend**: Vanilla HTML/CSS/JS
