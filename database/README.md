# PostgreSQL Database

The server uses PostgreSQL through `pg` and the `DATABASE_URL` environment
variable. No SQLite database is used at runtime.

## Initialize

Set `DATABASE_URL` in `.env`, then initialize the schema and seed data:

```bash
npm run init-db
```

The initializer creates missing objects from `schema.sql` and applies
`seed.sql`; it does not delete or reset existing PostgreSQL data. Runtime
modules also create their own tables when needed.

Legacy SQLite files are not imported automatically. If an old SQLite database
contains data that must be retained, migrate and validate that data separately
before switching users to this PostgreSQL database.

## Shared Game Booking

Speed Bingo and Spin & Win bookings, wallet debits, and round state are stored
through PostgreSQL transactions. Booking locks the player's wallet row while
charging the stake so concurrent bookings cannot overwrite each other's
balance updates.

## Database Helper

The compatibility helper accepts `?` placeholders and converts them to
PostgreSQL parameters:

```javascript
const { Database } = require('./database/db-config');

const db = new Database();
const user = await db.get('SELECT * FROM users WHERE id = ?', [1]);
await db.close();
```

Use PostgreSQL backup and restore tools for database backups; the legacy
SQLite-file restore operation is not supported.
