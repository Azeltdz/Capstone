const { Pool } = require('pg');
const config = require('./config');

// Connection-level errors: the client is thrown away instead of going back to the pool.
const TRANSIENT = /connection terminated|ECONNRESET|ETIMEDOUT|EPIPE|server closed the connection|timeout/i;
// Errors worth one automatic retry of a plain read (not statement timeouts: retrying a slow query only doubles the wait).
const RETRYABLE = /connection terminated|ECONNRESET|EPIPE|server closed the connection|timeout exceeded when trying to connect|connection error/i;

const pool = new Pool({
  connectionString: config.databaseURI,
  ssl: config.dbSsl ? { rejectUnauthorized: false } : false,
  max: 5,                            // a small pooler can refuse a burst of new connections
  idleTimeoutMillis: 20000,
  query_timeout: 25000,
  connectionTimeoutMillis: 10000,
  keepAlive: true,
  keepAliveInitialDelayMillis: 5000,
  statement_timeout: 20000,          // a runaway query is cancelled after 20 s
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err.message);
});

// Open a few connections at startup, one after the other, and keep one alive, so the first page load
// never has to open a burst of new connections at once.
if (process.env.NODE_ENV !== 'test') {
  (async () => {
    for (let i = 0; i < 3; i++) {
      try { await pool.query('SELECT 1'); } catch (e) { console.warn('DB warm-up failed:', e.message); }
    }
  })();
  setInterval(() => pool.query('SELECT 1').catch(() => {}), 15000).unref();
}

// A plain SELECT that hit a dead connection is retried once on a fresh connection.
// Writes and transactions are never retried.
const rawQuery = pool.query.bind(pool);
pool.query = async function (...args) {
  const sql = args[0];
  const isRead =
    typeof sql === 'string' &&
    /^\s*(SELECT|WITH)\b/i.test(sql) &&
    !/\b(INSERT|UPDATE|DELETE)\b/i.test(sql) &&
    typeof args[args.length - 1] !== 'function';
  try {
    return await rawQuery(...args);
  } catch (err) {
    if (isRead && RETRYABLE.test(err?.message ?? '')) {
      console.warn('DB read hit a dead connection, retrying once:', err.message, '|', sql.replace(/\s+/g, ' ').slice(0, 70));
      return rawQuery(...args);
    }
    throw err;
  }
};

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