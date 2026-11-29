const config = require('../config/config');

function aiError(message) {
  const e = new Error(message);
  e.ai = true; // the controller turns these into a soft "unavailable" reply, not a 500
  return e;
}

async function tryModel(model, { system, user }) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const generationConfig = { temperature: 0.2, responseMimeType: 'application/json', maxOutputTokens: 2048 };
  if (config.geminiThinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: config.geminiThinkingLevel };

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.geminiApiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: 'user', parts: [{ text: user }] }],
      generationConfig,
    }),
    signal: AbortSignal.timeout(30000),
  });

  if (!res.ok) {
    console.error(`Gemini ${model} HTTP ${res.status}:`, (await res.text()).slice(0, 300)); // never sent to the browser
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const text = (data.candidates?.[0]?.content?.parts ?? []).map((p) => p.text ?? '').join('');
  if (!text) throw new Error('empty answer');
  return { text, usage: data.usageMetadata ?? {} };
}

// Tries each model in GEMINI_MODELS until one answers. Total time is capped at about 45 seconds.
async function callGemini(prompt) {
  if (!config.aiEnabled || !config.geminiApiKey) throw aiError('AI insights are turned off.');
  const started = Date.now();
  let busy = false;

  for (const model of config.geminiModels) {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (Date.now() - started > 80000) break;
      try {
        const out = await tryModel(model, prompt);
        return { ...out, model };
      } catch (err) {
        if (err.status === 429 || err.status === 503) busy = true;
        console.error(`Gemini ${model} failed:`, err.message);
        if (err.status !== 503) break; // only a "high demand" 503 is worth one more try on the same model
        await new Promise((r) => setTimeout(r, 2000));
      }
    }
  }
  throw aiError(busy
    ? 'The free AI quota is busy or used up right now. Try again in a few minutes.'
    : 'The AI service did not respond in time.');
}

module.exports = { callGemini, aiError };