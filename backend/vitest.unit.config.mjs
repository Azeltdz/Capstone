import { defineConfig } from 'vitest/config';

// Pure logic only: no database, no network. Runs in about a second.
export default defineConfig({
  test: {
    name: 'unit',
    environment: 'node',
    include: ['tests/unit/**/*.test.mjs'],
  },
});
