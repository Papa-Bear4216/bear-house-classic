import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./_db.js', () => ({ dbGetHouseholdKeys: vi.fn() }));
vi.mock('./_crypto.js', () => ({ decryptSecret: vi.fn() }));

import { dbGetHouseholdKeys } from './_db.js';
import { decryptSecret } from './_crypto.js';
import { resolveAiKeys } from './_aiKeys.js';

describe('resolveAiKeys', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.OPENROUTER_API_KEY;
    vi.mocked(dbGetHouseholdKeys).mockResolvedValue({
      byo_anthropic_key_encrypted: null,
      byo_gemini_key_encrypted: null,
    });
  });

  it('uses GEMINI_API_KEY, then GOOGLE_GENERATIVE_AI_API_KEY', async () => {
    process.env.GEMINI_API_KEY = 'gemini-primary';
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'gemini-alias';
    await expect(resolveAiKeys('house')).resolves.toMatchObject({ geminiKey: 'gemini-primary' });

    delete process.env.GEMINI_API_KEY;
    await expect(resolveAiKeys('house')).resolves.toMatchObject({ geminiKey: 'gemini-alias' });
  });

  it('prefers the household Gemini key over the server key', async () => {
    process.env.GEMINI_API_KEY = 'server-gemini';
    vi.mocked(dbGetHouseholdKeys).mockResolvedValue({
      byo_anthropic_key_encrypted: null,
      byo_gemini_key_encrypted: 'encrypted',
    });
    vi.mocked(decryptSecret).mockResolvedValue('household-gemini');
    await expect(resolveAiKeys('house')).resolves.toMatchObject({ geminiKey: 'household-gemini' });
  });
});
