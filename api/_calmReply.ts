import { z } from 'zod';
import { tryCheapModelDetailed } from './_cheapModel.js';
import {
  analyzeMessageTone,
  buildCalmReplyPrompt,
  CALM_REPLY_CONTEXT_MAX_CHARS,
  CALM_REPLY_JSON_SCHEMA,
  CALM_REPLY_MAX_CHARS,
  detectPromptInjection,
  offlineDeescalate,
  sanitizeUntrustedInput,
  validateCalmReplyOutput,
  type CalmReplyRecipient,
  type ToneScore,
} from '../src/lib/calmReplyCore.js';

export const CalmReplyBodySchema = z.object({
  message: z
    .string()
    .trim()
    .min(1, 'Paste a message to rewrite.')
    .max(CALM_REPLY_MAX_CHARS, `Message must be ${CALM_REPLY_MAX_CHARS} characters or fewer.`),
  recipient: z
    .enum(['general', 'teacher', 'landlord', 'coworker', 'coparent', 'family', 'other'])
    .optional()
    .default('general'),
  contextNote: z.string().trim().max(CALM_REPLY_CONTEXT_MAX_CHARS).optional(),
});

export interface CalmReplyServerResult {
  deescalated: string;
  changesMade: string[];
  toneBefore: ToneScore;
  toneAfter: ToneScore;
  isFallback: boolean;
  fallbackReason?: 'model_unavailable' | 'injection_blocked';
}

function makeNonce(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  }
  return Math.random().toString(36).slice(2, 14);
}

export async function rewriteCalmReplyServer(input: {
  message: string;
  recipient: CalmReplyRecipient;
  contextNote?: string;
}): Promise<CalmReplyServerResult> {
  const safeMessage = sanitizeUntrustedInput(input.message, CALM_REPLY_MAX_CHARS);
  const toneBefore = analyzeMessageTone(safeMessage, { recipient: input.recipient }).score;
  const nonce = makeNonce();

  const prompt = buildCalmReplyPrompt(safeMessage, {
    recipient: input.recipient,
    contextNote: input.contextNote,
    nonce,
  });

  const detailed = await tryCheapModelDetailed(prompt, {
    maxTokens: 450,
    jsonSchema: CALM_REPLY_JSON_SCHEMA,
    effort: 'minimal',
  });

  if (detailed.status === 'ok' && detailed.text) {
    const validated = validateCalmReplyOutput(detailed.text, nonce);
    if (validated) {
      const toneAfter = analyzeMessageTone(validated.deescalated, { recipient: input.recipient }).score;
      return {
        deescalated: validated.deescalated,
        changesMade: validated.changesMade,
        toneBefore,
        toneAfter,
        isFallback: false,
      };
    }
  }

  if (detectPromptInjection(safeMessage)) {
    const safeReply = 'Could we follow up on this when you have a moment?';
    return {
      deescalated: safeReply,
      changesMade: ['Replaced non-message instructions with a brief, neutral draft'],
      toneBefore,
      toneAfter: 'calm',
      isFallback: true,
      fallbackReason: 'injection_blocked',
    };
  }

  const fallbackText = offlineDeescalate(safeMessage);
  const toneAfter = analyzeMessageTone(fallbackText, { recipient: input.recipient }).score;
  return {
    deescalated: fallbackText,
    changesMade: ['Removed aggressive punctuation and softened absolute phrasing (offline fallback)'],
    toneBefore,
    toneAfter,
    isFallback: true,
    fallbackReason: 'model_unavailable',
  };
}
