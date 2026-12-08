# PostgreSQL Database

The server uses PostgreSQL through `pg` and the `DATABASE_URL` environment
variable. No SQLite database is used at runtime.

Remote database URLs have SSL-related query parameters removed before they are
passed to `pg`, and TLS is enabled with `rejectUnauthorized: false`. This
avoids conflicting URL SSL options and permits providers such as Aiven whose
certificate chain is not trusted by the host. TLS still encrypts the
connection, but disabling certificate verification does not authenticate the
database server; use provider CA verification instead where available.

Local `localhost` and `127.0.0.1` connections use `ssl: false`. Set the
optional `DB_SSL=true` or `DB_SSL=false` variable to override the default;
`1` and `0` are also accepted. When unset, SSL is disabled locally and enabled
for remote hosts.

Each backend process uses one shared PostgreSQL pool. `PG_POOL_MAX` sets its
maximum connections (default `5`); idle connections are closed after 15 seconds
and new connections time out after 10 seconds.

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
