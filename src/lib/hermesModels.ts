/**
 * Hermes model catalog shared by the settings picker and the API.
 *
 * Checked against Google's Gemini deprecations page on 2026-12-08:
 * - gemini-2.0-flash shut down 2026-06-01
 * - gemini-2.5-flash is deprecated; requests route to gemini-3.5-flash-lite
 * - gemini-2.5-pro is deprecated; requests route to gemini-3.8-flash
 * Flash-Lite's default thinking level drops tool calls, so everyday Gemini
 * Hermes uses gemini-3.6-flash. The smarter option is gemini-3.8-flash,
 * the documented replacement for gemini-2.5-pro.
 */

export const GEMINI_FLASH_MODEL = 'gemini-3.6-flash';
export const GEMINI_PRO_MODEL = 'gemini-3.8-flash';

export const HERMES_MODEL_TIERS = ['haiku', 'sonnet', 'gemini-flash', 'gemini-pro'] as const;
export type HermesModelTier = (typeof HERMES_MODEL_TIERS)[number];

export const HERMES_TIER_MODELS: Record<HermesModelTier, string> = {
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-5',
  'gemini-flash': GEMINI_FLASH_MODEL,
  'gemini-pro': GEMINI_PRO_MODEL,
};

export function parseHermesModelTier(value: unknown): HermesModelTier {
  return HERMES_MODEL_TIERS.includes(value as HermesModelTier) ? (value as HermesModelTier) : 'haiku';
}

export function hermesModelIdForTier(tier: string | null | undefined): string {
  return HERMES_TIER_MODELS[parseHermesModelTier(tier)];
}

export function isGeminiModel(model: string | null | undefined): boolean {
  return !!model && model.startsWith('gemini-');
}

export function aiProviderLabel(tier: string | null | undefined): 'Gemini' | 'Claude' {
  return isGeminiModel(hermesModelIdForTier(tier)) ? 'Gemini' : 'Claude';
}
