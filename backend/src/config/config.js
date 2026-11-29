require('dotenv').config();

const config = Object.freeze({
    port: process.env.PORT || 3000,
    databaseURI: process.env.DATABASE_URI,
    nodeEnv : process.env.NODE_ENV || "development",
    accessTokenSecret: process.env.JWT_SECRET,
    accessTokenExpiry: process.env.JWT_EXPIRES_IN || '8h',
    clientUrl: process.env.CLIENT_URL,
    supabaseUrl: process.env.SUPABASE_URL, 
    supabaseServiceKey: process.env.SUPABASE_SERVICE_ROLE_KEY, 
    supabaseBucket: process.env.SUPABASE_BUCKET || 'menu-images',
    geminiApiKey: process.env.GEMINI_API_KEY,
    geminiModels: (process.env.GEMINI_MODELS || 'gemini-3.7-flash,gemini-3.6-flash,gemini-3.1-flash-lite').split(',').map((m) => m.trim()).filter(Boolean),
    geminiThinkingLevel: process.env.GEMINI_THINKING_LEVEL || '',
    aiEnabled: process.env.AI_ENABLED !== 'false',
    aiDailyCap: Number(process.env.AI_DAILY_CAP) || 30
});

module.exports = config;