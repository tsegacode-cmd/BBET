const CACHE_PREFIX = 'betki:cache:';
const memoryCache = new Map();
let redisClient;
let redisConnectionStarted = false;
let redisErrorReported = false;

function reportRedisError(error) {
    if (redisErrorReported) return;
    redisErrorReported = true;
    console.warn('[CACHE] Redis is unavailable; using process-local cache and PostgreSQL:', error.message);
}

function getRedisClient() {
    if (redisClient || redisConnectionStarted) return redisClient;
    const url = process.env.REDIS_URL;
    const host = process.env.REDIS_HOST;
    const port = Number(process.env.REDIS_PORT || 6379);
    if (!url && !host) return null;

    redisConnectionStarted = true;
    try {
        const { createClient } = require('redis');
        const options = {
            socket: {
                connectTimeout: 1000,
                reconnectStrategy: retries => Math.min(retries * 250, 3000)
            }
        };
        if (url) {
            options.url = url;
        } else {
            options.socket.host = host;
            options.socket.port = Number.isInteger(port) && port > 0 && port <= 65535 ? port : 6379;
            if (process.env.REDIS_PASSWORD) options.password = process.env.REDIS_PASSWORD;
        }

        redisClient = createClient(options);
        redisClient.on('error', reportRedisError);
        redisClient.connect().catch(reportRedisError);
        return redisClient;
    } catch (error) {
        reportRedisError(error);
        return null;
    }
}

function withTimeout(promise, milliseconds) {
    let timer;
    return Promise.race([
        promise,
        new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('Redis cache operation timed out.')), milliseconds);
        })
    ]).finally(() => clearTimeout(timer));
}

function readMemory(key) {
    const entry = memoryCache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
        memoryCache.delete(key);
        return undefined;
    }
    return entry.value;
}

function writeMemory(key, value, ttlSeconds) {
    memoryCache.set(key, {
        value,
        expiresAt: Date.now() + Math.max(1, ttlSeconds) * 1000
    });
}

async function getOrLoad(key, ttlSeconds, loader) {
    const redis = getRedisClient();
    if (redis && redis.isReady) {
        try {
            const cached = await withTimeout(redis.get(CACHE_PREFIX + key), 150);
            if (cached !== null) {
                const value = JSON.parse(cached);
                writeMemory(key, value, ttlSeconds);
                return value;
            }
        } catch (error) {
            reportRedisError(error);
            const localValue = readMemory(key);
            if (localValue !== undefined) return localValue;
        }
    } else {
        const localValue = readMemory(key);
        if (localValue !== undefined) return localValue;
    }

    const value = await loader();
    writeMemory(key, value, ttlSeconds);
    if (redis && redis.isReady) {
        try {
            await withTimeout(redis.set(CACHE_PREFIX + key, JSON.stringify(value), { EX: Math.max(1, ttlSeconds) }), 150);
        } catch (error) {
            reportRedisError(error);
        }
    }
    return value;
}

async function invalidate(key) {
    memoryCache.delete(key);
    const redis = getRedisClient();
    if (redis && redis.isReady) {
        try {
            await withTimeout(redis.del(CACHE_PREFIX + key), 150);
        } catch (error) {
            reportRedisError(error);
        }
    }
}

module.exports = { getOrLoad, invalidate };
