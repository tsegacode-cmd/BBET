// Shared signing for the platform's short-lived session tokens.
//
// The Fund chat and receipt endpoints used to be handed the username and
// password on every request, which meant a signed-in browser could not use them
// at all if the password was no longer sitting in sessionStorage. These tokens
// let the page prove who it is once, at sign-in, and then keep working.
//
// The secret lives in the database so restarting the server does not sign every
// browser out. Set FUND_TOKEN_SECRET in the environment to override it.
const crypto = require('crypto');
const { dbRun, dbGet } = require('../database/db');

let secret = null;

function getSecret(cb) {
    if (process.env.FUND_TOKEN_SECRET) {
        if (secret !== process.env.FUND_TOKEN_SECRET) {
            secret = process.env.FUND_TOKEN_SECRET;
        }
        return cb(null, secret);
    }
    if (secret) return cb(null, secret);

    dbRun(
        'CREATE TABLE IF NOT EXISTS fund_secrets (name TEXT PRIMARY KEY, value TEXT NOT NULL)',
        []
    ).then(() => dbGet(
        'SELECT value FROM fund_secrets WHERE name = $1',
        ['token_secret']
    )).then((row) => {
        if (row) {
            secret = row.value;
            return cb(null, secret);
        }
        secret = crypto.randomBytes(32).toString('hex');
        dbRun(
            `INSERT INTO fund_secrets (name, value)
             VALUES ($1, $2)
             ON CONFLICT (name) DO UPDATE SET value = EXCLUDED.value`,
            ['token_secret', secret]
        ).then(() => cb(null, secret)).catch((error) => cb(error));
    }).catch((error) => cb(error));
}

// expiresIn accepts a jsonwebtoken duration string.
function sign(payload, expiresIn, cb) {
    getSecret(function(err, key) {
        if (err) return cb(null, 'Could not create a session token');
        let token;
        try {
            token = require('jsonwebtoken').sign(payload, key, { expiresIn: expiresIn });
        } catch (e) {
            return cb(null, 'Could not create a session token');
        }
        cb(token, null);
    });
}

function verify(token, cb) {
    if (!token) return cb(null, 'Sign in to continue');
    getSecret(function(err, key) {
        if (err) return cb(null, 'Sign in to continue');
        let claims;
        try {
            claims = require('jsonwebtoken').verify(token, key);
        } catch (e) {
            return cb(null, 'Your session expired, please sign in again');
        }
        cb(claims, null);
    });
}

function getEncryptionKey() {
    const secret = String(process.env.ACCOUNT_AUTH_ENCRYPTION_KEY || '');
    if (secret.length < 32) {
        return Promise.reject(new Error('Set ACCOUNT_AUTH_ENCRYPTION_KEY to a random value of at least 32 characters before saving authentication secrets.'));
    }
    return Promise.resolve(crypto.createHash('sha256').update(`account-auth-settings:${secret}`).digest());
}

module.exports = { sign: sign, verify: verify, getEncryptionKey: getEncryptionKey };
