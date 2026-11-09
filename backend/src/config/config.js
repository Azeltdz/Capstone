const { Pool } = require('pg');
require('dotenv').config();

const config = Object.freeze({
    port: process.env.PORT || 3000,
    databaseURI: process.env.DATABASE_URL || process.env.DATABASE_URI,
    dbSsl: process.env.DB_SSL !== 'false',
    nodeEnv : process.env.NODE_ENV || "development",
    accessTokenSecret: process.env.JWT_SECRET,
    accessTokenExpiry: process.env.JWT_EXPIRES_IN || '8h',
    clientUrl: process.env.CLIENT_URL,
    supabaseUrl: process.env.SUPABASE_URL, 
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY, 
    supabaseBucket: process.env.SUPABASE_BUCKET || 'menu-images'
});

const pool = new Pool({
    connectionString: config.databaseURI,        // keep whatever you already use here
    ssl: { rejectUnauthorized: false },          // keep if you already have it
    max: 10,
    idleTimeoutMillis: 30000,                    // added: drop idle connections before the host does
    connectionTimeoutMillis: 10000,              // added: fail fast instead of hanging for 19 seconds
    keepAlive: true,                             // added: stop idle sockets being silently closed
    keepAliveInitialDelayMillis: 10000,          // added
});

pool.on('error', (err) => console.error('Idle database client Error:', err.message));
module.exports = config;