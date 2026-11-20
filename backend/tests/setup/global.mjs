import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

const MARKER = '_test_database';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal'];
const SCHEMA_FILE = path.resolve('tests/schema/schema_prod.sql');

const sameDatabase = (a, b) => {
  try {
    const x = new URL(a);
    const y = new URL(b);
    return x.hostname === y.hostname && x.port === y.port && x.pathname === y.pathname;
  } catch {
    return false;
  }
};

export default async function setup() {
  dotenv.config({ path: '.env.test', quiet: true });
  const url = process.env.TEST_DATABASE_URL;

  if (!url) throw new Error('TEST_DATABASE_URL is not set. Copy .env.test.example to .env.test and fill it in.');
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to run tests with NODE_ENV=production.');
  if (!fs.existsSync(SCHEMA_FILE)) {
    throw new Error(`Schema file not found: ${SCHEMA_FILE}. Put your pg_dump output there (see tests/README.md).`);
  }

  // Safety layer 1: never the database the app normally uses. Checks BOTH variable names,
  // in the environment and in the real .env file.
  const real = [process.env.DATABASE_URL, process.env.DATABASE_URI];
  if (fs.existsSync('.env')) {
    const parsed = dotenv.parse(fs.readFileSync('.env'));
    real.push(parsed.DATABASE_URL, parsed.DATABASE_URI);
  }
  if (real.some((r) => r && sameDatabase(r, url))) {
    throw new Error('TEST_DATABASE_URL points at the same database as your real DATABASE_URL / DATABASE_URI. Refusing to wipe it.');
  }

  const host = new URL(url).hostname;
  const client = new pg.Client({
    connectionString: url,
    ssl: LOCAL_HOSTS.includes(host) ? false : { rejectUnauthorized: false },
  });
  await client.connect();

  try {
    // Safety layer 2: only wipe a database that is empty, or that earlier test runs marked as theirs.
    const { rows } = await client.query(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`
    );
    const existing = rows.map((r) => r.table_name);
    if (existing.length > 0 && !existing.includes(MARKER)) {
      throw new Error(
        `The database in TEST_DATABASE_URL already has ${existing.length} table(s) and was not created by these tests. ` +
          'Refusing to wipe it. Use an empty database.'
      );
    }

    await client.query('DROP SCHEMA IF EXISTS public CASCADE');
    await client.query('CREATE SCHEMA IF NOT EXISTS extensions');
    await client.query('CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions');

    // The schema is your real database's structure (pg_dump --schema-only).
    // Lines starting with a backslash (\restrict, \unrestrict) are psql commands, not SQL.
    const sql = fs
      .readFileSync(SCHEMA_FILE, 'utf8')
      .split(/\r?\n/)
      .filter((line) => !line.startsWith('\\'))
      .join('\n');
    try {
      await client.query(sql);
    } catch (err) {
      throw new Error(
        `Loading ${SCHEMA_FILE} failed: ${err.message}. ` +
          'If it mentions transaction_timeout, your test PostgreSQL is older than 17. Use version 17 or newer.'
      );
    }

    await client.query('SET search_path TO public');
    await client.query(`CREATE TABLE public.${MARKER} (created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);

    // Reference data the dump does not contain.
    await client.query(`
      INSERT INTO public.container_sizes (code, label, price, sort_order) VALUES
        ('RE750','Ra750',10,1), ('RE500','Ra500',10,2), ('RE1600','Ra1600',15,3)
      ON CONFLICT (code) DO NOTHING`);
  } finally {
    await client.end();
  }
}
