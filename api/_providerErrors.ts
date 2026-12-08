/** User-facing copy for Claude/Gemini failures. Never includes raw provider bodies or keys. */

export function isProviderQuotaError(status: number, detail: string): boolean {
  if (status === 429 || status === 402) return true;
  const text = (detail || '').toLowerCase();
  return /quota|credit|billing|rate[_ ]limit|resource_exhausted|insufficient|payment required|overloaded|usage limit|too many requests/.test(text);
}

export function claudeFailureText(status: number, detail: string, geminiConfigured: boolean): string {
  const quota = isProviderQuotaError(status, detail);
  if (geminiConfigured) {
    return quota
      ? 'Claude is out of quota or rate-limited, so this reply came from Gemini.'
      : 'Claude did not respond, so this reply came from Gemini.';
  }
  if (quota) {
    return 'Claude is out of quota or rate-limited, and no Gemini key is configured. Add a Google API key in Settings → Household AI Keys, or set GEMINI_API_KEY on the server. You can also switch Hermes to Gemini in Settings.';
  }
  return status
    ? `Claude could not answer (error ${status}). Try again, or switch Hermes to Gemini in Settings.`
    : 'Claude could not answer. Try again, or switch Hermes to Gemini in Settings.';
}

export function geminiFailureText(status: number, detail: string): string {
  if (isProviderQuotaError(status, detail)) {
    return 'Gemini is rate-limited right now. Wait a moment and try again.';
  }
  if (status === 400 || status === 401 || status === 403) {
    return 'Gemini could not answer. Check the Google API key in Settings → Household AI Keys, or GEMINI_API_KEY on the server.';
  }
  return 'Gemini could not answer. Try again in a moment.';
}

export const GEMINI_KEY_MISSING = 'Gemini is selected, but no Google API key is configured. Add one in Settings → Household AI Keys, or set GEMINI_API_KEY (or GOOGLE_GENERATIVE_AI_API_KEY) on the server.';
