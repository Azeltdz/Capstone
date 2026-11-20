# Backend tests

    npm run test:unit          # pure logic, about 1 second, no database needed
    npm run test:integration   # real requests against a real PostgreSQL test database
    npm test                   # both

## One-time setup
1. Create an EMPTY PostgreSQL 17+ database for tests (Docker `postgres:17`, or a local install).
2. Copy `.env.test.example` to `.env.test` and set `TEST_DATABASE_URL`.
3. Put the output of `pg_dump --schema-only --no-owner --no-privileges --schema=public` in `tests/schema/schema_prod.sql`.
   The test database is built from that file. Re-dump it whenever you change the real database.
4. New database changes after that dump go in `src/migrations/` as `012_...sql` and so on, and in the next dump.

## Safety
Every integration run DROPS the whole `public` schema of the test database and rebuilds it. It refuses to run when
- `TEST_DATABASE_URL` is the same database as `DATABASE_URL` or `DATABASE_URI` (in the environment or in `.env`), or
- the database already has tables that these tests did not create.