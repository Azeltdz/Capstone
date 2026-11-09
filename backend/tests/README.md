# Backend tests

    npm run test:unit          # pure logic, about 1 second, no database needed
    npm run test:integration   # real requests against a real PostgreSQL test database
    npm test                   # both

## One-time setup
1. Create an EMPTY PostgreSQL database for tests (local install, Docker, or a second free Supabase project).
2. Copy `.env.test.example` to `.env.test` and set `TEST_DATABASE_URL`.
3. Make sure `src/migrations/` holds every migration (001 to 006). The test database is built from them.

## Safety
Every integration run DROPS all tables in the test database and rebuilds them. It refuses to run when
- `TEST_DATABASE_URL` is the same database as `DATABASE_URL`, or
- the database already has tables that these tests did not create.

## Layout
    tests/setup/global.mjs   safety checks, then build the schema from src/migrations
    tests/setup/env.mjs      points the app at the test database before it loads
    tests/helpers/db.mjs     seed data (2 branches, owner, 2 cashiers, recipes), tokens, ledger check
    tests/unit/              forecast engine, branch pace, units, CSV, dates
    tests/integration/       login and sessions, orders, tables, stock
