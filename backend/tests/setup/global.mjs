import fs from 'node:fs';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';

const MARKER = '_test_database';
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal'];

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

  // Safety layer 1: never the database the app normally uses.
  const realUrls = [process.env.DATABASE_URL];
  if (fs.existsSync('.env')) realUrls.push(dotenv.parse(fs.readFileSync('.env')).DATABASE_URL);
  if (realUrls.some((real) => real && sameDatabase(real, url))) {
    throw new Error('TEST_DATABASE_URL points at the same database as DATABASE_URL. Refusing to wipe it.');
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

    for (const name of existing) await client.query(`DROP TABLE IF EXISTS "${name}" CASCADE`);
    await client.query(`CREATE TABLE ${MARKER} (created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())`);

    // The schema is built from the same migration files that production uses.
    const dir = path.resolve('src/migrations');
    const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
    if (files.length === 0) throw new Error(`No migration files found in ${dir}`);
    for (const file of files) {
      try {
        await client.query(fs.readFileSync(path.join(dir, file), 'utf8'));
      } catch (err) {
        throw new Error(`Migration ${file} failed on an empty database: ${err.message}`);
      }
    }
  } finally {
    await client.end();
  }
}
