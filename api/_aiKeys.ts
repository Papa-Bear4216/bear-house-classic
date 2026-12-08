import { dbGetHouseholdKeys } from './_db.js';
import { decryptSecret } from './_crypto.js';

/**
 * Resolves the effective Anthropic/Gemini keys for one request: a
 * household's own BYO key if they've set one (api/settings-keys.ts), else
 * falls back to this app's shared env var keys. Every AI-calling route
 * should call this right after resolving householdId, instead of reading
 * process.env.ANTHROPIC_API_KEY / GEMINI_API_KEY directly.
 */
export async function resolveAiKeys(householdId: string): Promise<{
  anthropicKey: string | undefined;
  geminiKey: string | undefined;
}> {
  const sharedAnthropic = process.env.ANTHROPIC_API_KEY;
  // GEMINI_API_KEY is the project convention. GOOGLE_GENERATIVE_AI_API_KEY is
  // accepted so a Vercel project that followed the AI SDK name still works.
  const sharedGemini = process.env.GEMINI_API_KEY || process.env.GOOGLE_GENERATIVE_AI_API_KEY;

  const stored = await dbGetHouseholdKeys(householdId);

  // Platform-paid Claude calls go through OpenRouter when set. The Vercel AI Gateway key is deliberately NOT used here yet: the
  // gateway path for tool-using chat is untested (it only powers the cheap text tier in _cheapModel.ts)
  // (api/_anthropicEndpoint.ts routes on the sk-or- prefix); a household's own
  // BYO Anthropic key below still overrides it and goes direct.
  let anthropicKey = process.env.OPENROUTER_API_KEY || sharedAnthropic;
  if (stored.byo_anthropic_key_encrypted) {
    try {
      anthropicKey = await decryptSecret(stored.byo_anthropic_key_encrypted);
    } catch (e) {
      console.error('Failed to decrypt household Anthropic key, falling back to shared:', e);
    }
  }

  let geminiKey = sharedGemini;
  if (stored.byo_gemini_key_encrypted) {
    try {
      geminiKey = await decryptSecret(stored.byo_gemini_key_encrypted);
    } catch (e) {
      console.error('Failed to decrypt household Gemini key, falling back to shared:', e);
    }
  }

  return { anthropicKey, geminiKey };
}
