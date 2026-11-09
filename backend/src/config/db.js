const { Pool } = require('pg');
const config = require('./config');

// Connection-level errors: the client is thrown away instead of going back to the pool.
const TRANSIENT = /connection terminated|ECONNRESET|ETIMEDOUT|EPIPE|server closed the connection|timeout/i;

const pool = new Pool({
  connectionString: config.databaseURI,
  ssl: config.dbSsl ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,          // drop idle clients before the host does
  connectionTimeoutMillis: 10000,    // fail in 10 s instead of hanging for 19
  keepAlive: true,                   // stop idle sockets being closed silently
  keepAliveInitialDelayMillis: 10000,
  statement_timeout: 20000,          // a runaway query is cancelled after 20 s
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err);
});

pool.withTransaction = async (fn) => {
  const client = await pool.connect();
  let destroy = false;
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    destroy = TRANSIENT.test(err?.message ?? '');
    try { await client.query('ROLLBACK'); } catch { destroy = true; }
    throw err;
  } finally {
    client.release(destroy);
  }
};

module.exports = pool;