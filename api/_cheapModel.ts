/**
 * Cheap model tier for low-stakes text calls (daily briefing, task enrichment,
 * Gmail suggestions). Goes through the Vercel AI Gateway's OpenAI-compatible
 * endpoint, so it works with any gateway model id. Tool-using chat and image
 * reading are NOT routed here — they stay on Claude.
 *
 * Off unless AI_GATEWAY_API_KEY or the deployment's VERCEL_OIDC_TOKEN is present. Returns null on any miss so callers
 * fall through to their normal Claude/Gemini key path.
 *
 * Effort: this file posts to `/v1/chat/completions`. AI Gateway's Chat
 * Completions docs say to set the standard `reasoning_effort` field when the
 * caller only needs an effort level (`none | minimal | low | medium | high |
 * xhigh | max`). The same setting can be nested as `reasoning.effort`, and
 * that object's `max_tokens` is a thinking budget that must not be combined
 * with `effort` — we never send `reasoning`. The Anthropic Messages API uses
 * a different name, `output_config.effort`, on `/v1/messages`; this client
 * does not call that endpoint.
 * https://vercel.com/docs/ai-gateway/sdks-and-apis/openai-chat-completions/reasoning
 */

import { logError } from './_log.js';

const GATEWAY_CHAT_URL = 'https://ai-gateway.vercel.sh/v1/chat/completions';
// Quality first, cost second: Haiku 5.5 costs the same as Flash-Lite ($0.10/$0.50 vs $0.10/$0.40 per M)
// and is the safer default for JSON extraction; flash-lite stays a candidate pending an eval.
// Confirmed gateway id: `anthropic/claude-haiku-5.5` (already the default in this file).
const DEFAULT_CHEAP_MODEL = 'anthropic/claude-haiku-5.5';

// The AI Gateway free tier returns 403 for Claude and Gemini. Calm Reply and
// Hermes have no other provider, so they use a model the free tier allows.
export const FREE_TIER_MODEL = 'openai/gpt-5-nano';

export type CheapModelStatus = 'ok' | 'invalid' | 'limit' | 'timeout' | 'empty' | 'error';
export type CheapTokenSource = 'reported' | 'estimated';
export type CheapEffort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface CheapModelUsage {
  input: number;
  output: number;
}

export interface CheapModelDetailed {
  text: string | null;
  usage: CheapModelUsage | null;
  tokenSource: CheapTokenSource;
  status: CheapModelStatus;
}

export interface CheapJsonSchema {
  name: string;
  schema: Record<string, unknown>;
  strict?: boolean;
  description?: string;
}

export interface CheapModelOptions {
  maxTokens?: number;
  jsonSchema?: CheapJsonSchema;
  effort?: CheapEffort;
  model?: string;
}

// An explicit gateway key wins; otherwise the deployment's own OIDC token (Vercel
// injects VERCEL_OIDC_TOKEN, so no key has to be created or stored).
function gatewayToken(): string | undefined {
  return process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN;
}

export function cheapModelEnabled(): boolean {
  return !!gatewayToken() && process.env.HERMES_CHEAP_MODEL !== 'off';
}

function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

function estimated(prompt: string, output: string): CheapModelUsage {
  return { input: estimateTokens(prompt), output: estimateTokens(output) };
}

function readReportedUsage(usage: unknown): CheapModelUsage | null {
  if (!usage || typeof usage !== 'object') return null;
  const row = usage as Record<string, unknown>;
  const input = row.prompt_tokens ?? row.input_tokens;
  const output = row.completion_tokens ?? row.output_tokens;
  if (typeof input !== 'number' || typeof output !== 'number') return null;
  if (!Number.isFinite(input) || !Number.isFinite(output)) return null;
  return { input, output };
}

function result(
  status: CheapModelStatus,
  text: string | null,
  prompt: string,
  output: string,
  reported: CheapModelUsage | null,
): CheapModelDetailed {
  if (reported) return { text, usage: reported, tokenSource: 'reported', status };
  return { text, usage: estimated(prompt, output), tokenSource: 'estimated', status };
}

// Only the short error code is logged: the full body can echo request details.
async function readErrorType(res: Response): Promise<string | null> {
  try {
    const data = (await res.json()) as { error?: { type?: unknown } };
    return typeof data?.error?.type === 'string' ? data.error.type : null;
  } catch {
    return null;
  }
}

function isTimeout(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name;
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  const message = (err as { message?: string }).message ?? '';
  return /timeout/i.test(message);
}

export async function tryCheapModelDetailed(prompt: string, options: CheapModelOptions = {}): Promise<CheapModelDetailed> {
  if (!cheapModelEnabled()) return { text: null, usage: null, tokenSource: 'estimated', status: 'error' };

  const maxTokens = options.maxTokens ?? 600;
  const body: Record<string, unknown> = {
    model: options.model || process.env.HERMES_CHEAP_MODEL || DEFAULT_CHEAP_MODEL,
    max_tokens: maxTokens,
    messages: [{ role: 'user', content: prompt }],
  };
  if (options.jsonSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: {
        name: options.jsonSchema.name,
        schema: options.jsonSchema.schema,
        ...(options.jsonSchema.strict !== undefined ? { strict: options.jsonSchema.strict } : {}),
        ...(options.jsonSchema.description ? { description: options.jsonSchema.description } : {}),
      },
    };
  }
  if (options.effort) body.reasoning_effort = options.effort;

  try {
    const res = await fetch(GATEWAY_CHAT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${gatewayToken()}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) {
      const errorType = await readErrorType(res);
      logError('cheap-model', `AI Gateway returned ${res.status}`, { status: res.status, errorType, model: body.model });
      // A rate limit or an account block (bad key, no credit) is not the model's
      // fault. 'limit' makes the router pause and retry later; 'error' would add
      // a strike, and two strikes stop Hermes until someone resets it by hand.
      const blocked = [401, 402, 403, 429].includes(res.status);
      return result(blocked ? 'limit' : 'error', null, prompt, '', null);
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch {
      return result('invalid', null, prompt, '', null);
    }
    const payload = data as {
      choices?: Array<{ message?: { content?: unknown } }>;
      usage?: unknown;
    };
    const content = payload?.choices?.[0]?.message?.content;
    const reported = readReportedUsage(payload?.usage);
    if (typeof content !== 'string' || !content.trim()) {
      return result('empty', null, prompt, '', reported);
    }
    if (options.jsonSchema) {
      try {
        JSON.parse(content);
      } catch {
        return result('invalid', content, prompt, content, reported);
      }
    }
    return result('ok', content, prompt, content, reported);
  } catch (err) {
    if (isTimeout(err)) return result('timeout', null, prompt, '', null);
    return result('error', null, prompt, '', null);
  }
}

export async function tryCheapModel(prompt: string, maxTokens = 600): Promise<string | null> {
  const detailed = await tryCheapModelDetailed(prompt, { maxTokens });
  return detailed.status === 'ok' ? detailed.text : null;
}
