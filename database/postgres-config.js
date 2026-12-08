function getPostgresConfig(connectionString = process.env.DATABASE_URL) {
    if (!connectionString) {
        throw new Error('DATABASE_URL is required');
    }

    const max = Number(process.env.PG_POOL_MAX || 8);
    if (!Number.isSafeInteger(max) || max < 1) {
        throw new Error('PG_POOL_MAX must be a positive integer');
    }

    const databaseUrl = new URL(connectionString);
    const sslParameters = new Set(['ssl', 'sslmode', 'sslcert', 'sslkey', 'sslrootcert']);
    for (const key of [...databaseUrl.searchParams.keys()]) {
        if (sslParameters.has(key.toLowerCase())) {
            databaseUrl.searchParams.delete(key);
        }
    }

    const hostname = databaseUrl.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    const isLocalhost = hostname === 'localhost'
        || hostname.endsWith('.localhost')
        || hostname === '::1'
        || /^127(?:\.\d{1,3}){3}$/.test(hostname)
        || hostname === '0.0.0.0';

    const sslOverride = String(process.env.DB_SSL || '').trim().toLowerCase();
    let ssl;
    if (sslOverride === 'true' || sslOverride === '1') {
        ssl = { rejectUnauthorized: false };
    } else if (sslOverride === 'false' || sslOverride === '0') {
        ssl = false;
    } else if (sslOverride) {
        throw new Error('DB_SSL must be set to true or false');
    } else {
        ssl = isLocalhost ? false : { rejectUnauthorized: false };
    }

    return {
        connectionString: databaseUrl.toString(),
        ssl,
        max,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 20000,
        keepAlive: true
    };
}

module.exports = { getPostgresConfig };
