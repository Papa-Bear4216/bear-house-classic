// src/lib/hermesNeutral.ts
// Shared Calm Reply + Hermes Neutral Co-Parent Mode (BIFF: Brief, Informative, Friendly, Firm)
import { z } from 'zod';
import { apiUrl } from './api';
import { getAccessToken } from './householdAuth';
import {
  analyzeMessageTone,
  buildCalmReplyPrompt,
  CALM_REPLY_MAX_CHARS,
  offlineDeescalate,
  RECIPIENT_OPTIONS,
  type CalmReplyRecipient,
  type DeescalationResult,
  type ToneAnalysis,
  type ToneScore,
} from './calmReplyCore';

export {
  analyzeMessageTone,
  CALM_REPLY_MAX_CHARS,
  offlineDeescalate,
  RECIPIENT_OPTIONS,
  type CalmReplyRecipient,
  type DeescalationResult,
  type ToneAnalysis,
  type ToneScore,
};

export interface CalmReplyOptions {
  recipient?: CalmReplyRecipient;
  contextNote?: string;
  surface?: 'app' | 'public';
}

export interface CalmReplyResult extends DeescalationResult {
  rateLimited?: boolean;
  retryAfterSeconds?: number;
  errorMessage?: string;
}

const RewriteSchema = z.object({
  deescalated: z.string().trim().min(1),
  changesMade: z.union([z.array(z.string()), z.string().transform((s) => [s])]).default([]),
});

/**
 * Analyzes co-parent message draft for potential conflict, hostility, or high-friction phrasing.
 */
export function analyzeCoParentTone(text: string): ToneAnalysis {
  return analyzeMessageTone(text, { recipient: 'coparent' });
}

function parseLegacyJsonText(rawText: string): { deescalated: string; changesMade: string[] } | null {
  const cleanJson = rawText.replace(/^```json\s*/i, '').replace(/```\s*$/, '').trim();
  try {
    const candidate = JSON.parse(cleanJson);
    const validated = RewriteSchema.safeParse(candidate);
    if (!validated.success) return null;
    return validated.data;
  } catch {
    return null;
  }
}

function buildOfflineFallback(originalText: string, recipient: CalmReplyRecipient): CalmReplyResult {
  const analysis = analyzeMessageTone(originalText, { recipient });
  const fallbackText = offlineDeescalate(originalText);
  const fallbackTone = analyzeMessageTone(fallbackText, { recipient });
  return {
    original: originalText,
    deescalated: fallbackText,
    changesMade: ['Removed aggressive punctuation and softened absolute phrasing (offline fallback)'],
    toneBefore: analysis.score,
    toneAfter: fallbackTone.score,
    isFallback: true,
  };
}

/**
 * Rewrites any message draft into a calm, clear reply.
 * - `surface: 'public'` calls `/api/calm-reply` with no auth headers or local storage.
 * - `surface: 'app'` (default) calls `/api/calm-reply` with the household token, and falls back
 *   to `/api/chat` if the server cheap-model tier is unavailable.
 */
export async function rewriteCalmReply(
  originalText: string,
  options: CalmReplyOptions = {},
): Promise<CalmReplyResult> {
  const recipient = options.recipient ?? 'general';
  const surface = options.surface ?? 'app';
  const analysis = analyzeMessageTone(originalText, { recipient });

  const token = surface === 'public' ? null : await getAccessToken();

  try {
    const res = await fetch(apiUrl('/api/calm-reply'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify({
        message: originalText,
        recipient,
        ...(options.contextNote ? { contextNote: options.contextNote } : {}),
      }),
    });

    if (res.status === 429) {
      const body = (await res.json().catch(() => ({}))) as { error?: string; retryAfterSeconds?: number };
      const retryAfterSeconds = typeof body.retryAfterSeconds === 'number' ? body.retryAfterSeconds : 60;
      return {
        original: originalText,
        deescalated: '',
        changesMade: [],
        toneBefore: analysis.score,
        toneAfter: analysis.score,
        isFallback: false,
        rateLimited: true,
        retryAfterSeconds,
        errorMessage: body.error || `Too many checks right now. Try again in ${retryAfterSeconds}s.`,
      };
    }

    if (res.ok) {
      const data = (await res.json()) as Record<string, unknown>;
      const direct = RewriteSchema.safeParse(data);
      if (direct.success) {
        const isServerFallback = data.isFallback === true;
        const fallbackReason = typeof data.fallbackReason === 'string' ? data.fallbackReason : undefined;

        if (!isServerFallback || surface === 'public' || fallbackReason !== 'model_unavailable' || !token) {
          const afterAnalysis = analyzeMessageTone(direct.data.deescalated, { recipient });
          return {
            original: originalText,
            deescalated: direct.data.deescalated,
            changesMade:
              direct.data.changesMade.length > 0
                ? direct.data.changesMade
                : ['Rewritten for clarity and calm tone'],
            toneBefore: analysis.score,
            toneAfter: afterAnalysis.score,
            isFallback: isServerFallback,
          };
        }
      } else if (typeof data.text === 'string') {
        const legacy = parseLegacyJsonText(data.text);
        if (legacy) {
          const afterAnalysis = analyzeMessageTone(legacy.deescalated, { recipient });
          return {
            original: originalText,
            deescalated: legacy.deescalated,
            changesMade:
              legacy.changesMade.length > 0
                ? legacy.changesMade
                : ['Rewritten for BIFF clarity and de-escalation'],
            toneBefore: analysis.score,
            toneAfter: afterAnalysis.score,
            isFallback: false,
          };
        }
      }
    }
  } catch {
    // Non-fatal: fall through to /api/chat (for authed app) or offline fallback
  }

  if (surface === 'app' && token) {
    try {
      const prompt = buildCalmReplyPrompt(originalText, {
        recipient,
        contextNote: options.contextNote,
        nonce: 'app',
      });
      const res = await fetch(apiUrl('/api/chat'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          prompt,
          format: 'json',
          neutralMode: recipient === 'coparent',
          outputSchema: JSON.stringify({
            deescalated: 'string',
            changesMade: ['string'],
          }),
        }),
      });

      if (res.ok) {
        const data = (await res.json()) as { text?: unknown; response?: unknown };
        const rawText = typeof data.text === 'string' ? data.text : typeof data.response === 'string' ? data.response : '';
        const parsed = parseLegacyJsonText(rawText);
        if (parsed) {
          const afterAnalysis = analyzeMessageTone(parsed.deescalated, { recipient });
          return {
            original: originalText,
            deescalated: parsed.deescalated,
            changesMade:
              parsed.changesMade.length > 0
                ? parsed.changesMade
                : ['Rewritten for clarity and calm tone'],
            toneBefore: analysis.score,
            toneAfter: afterAnalysis.score,
            isFallback: false,
          };
        }
      }
    } catch {
      // Non-fatal: offline fallback below
    }
  }

  return buildOfflineFallback(originalText, recipient);
}

/**
 * Uses Hermes LLM to de-escalate a co-parenting message into a polished BIFF communication.
 */
export async function deescalateWithHermes(
  originalText: string,
  contextNote?: string,
): Promise<DeescalationResult> {
  return rewriteCalmReply(originalText, {
    recipient: 'coparent',
    contextNote,
    surface: 'app',
  });
}
