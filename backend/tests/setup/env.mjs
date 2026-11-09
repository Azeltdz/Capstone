import dotenv from 'dotenv';

dotenv.config({ path: '.env.test', quiet: true });

if (!process.env.TEST_DATABASE_URL) {
  throw new Error('TEST_DATABASE_URL is not set. Copy .env.test.example to .env.test and fill it in.');
}

// Set before the app is loaded, so config.js can never fall back to the real database from .env.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
process.env.JWT_SECRET = 'test-secret-not-for-production';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.DOTENV_CONFIG_QUIET = 'true';
process.env.LOGIN_MAX_FAILED_ATTEMPTS = '1000'; // most tests sign in a lot. The rate-limit test sets its own.
