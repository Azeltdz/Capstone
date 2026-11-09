import { defineConfig } from 'vitest/config';

// Real HTTP requests against the real Express app and a real PostgreSQL test database.
export default defineConfig({
  test: {
    name: 'integration',
    environment: 'node',
    include: ['tests/integration/**/*.test.mjs'],
    globalSetup: ['./tests/setup/global.mjs'], // once per run: safety check, then build the schema
    setupFiles: ['./tests/setup/env.mjs'],     // before every test file: point the app at the test database
    fileParallelism: false,                    // all files share one database, so run them one at a time
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
