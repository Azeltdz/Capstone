import dotenv from 'dotenv';

dotenv.config({ path: '.env.test', quiet: true });

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  throw new Error('TEST_DATABASE_URL is not set. Copy .env.test.example to .env.test and fill it in.');
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '::1', '[::1]', 'host.docker.internal'];
const isLocal = LOCAL_HOSTS.includes(new URL(url).hostname);

// Set BEFORE the app is loaded. The app reads DATABASE_URL first and DATABASE_URI second,
// so both are pointed at the test database. The real .env can never win (dotenv never overrides).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = url;
process.env.DATABASE_URI = url;
process.env.DB_SSL = isLocal ? 'false' : 'true';
process.env.JWT_SECRET = 'test-secret-not-for-production';
process.env.CLIENT_URL = 'http://localhost:5173';
process.env.DOTENV_CONFIG_QUIET = 'true';

// The photo storage code creates its Supabase client when it is loaded, so it needs a value.
// The tests replace the real storage calls (see helpers/native.mjs), so nothing is ever sent.
process.env.SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.SUPABASE_BUCKET = 'test-menu';
process.env.SUPABASE_PROOF_BUCKET = 'test-proofs';

// The AI is off in every test unless a test file switches it on before the app loads. No test can reach Google.
process.env.AI_ENABLED = 'false';
process.env.GEMINI_API_KEY = '';