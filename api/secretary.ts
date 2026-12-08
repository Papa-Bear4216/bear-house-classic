/**
 * Hermes — Bear House Family Secretary (Edge Runtime)
 */
export const config = { runtime: 'edge' };

import { tryCheapModel } from './_cheapModel.js';
import { tryBridge } from './_subscriptionBridge.js';
import { anthropicTarget } from './_anthropicEndpoint.js';
import { dbGet, resolveHouseholdIdByWebhookToken } from './_db.js';
import { filterVisibleFamilyItems } from './_hermesPrivacy.js';
import { resolveAiKeys } from './_aiKeys.js';
import { checkRateLimit } from './_rateLimit.js';
import { parseBody, SecretaryBodySchema, SecretaryParseSchema } from './_schemas.js';
import { json as j } from './_responseHelpers.js';
import { GEMINI_MODEL, CLAUDE_MODELS, HERMES_PERSONA } from './_aiModels.js';

import { handleCorsPreflight } from './_cors.js';
import { webhookToken } from './_webhookToken.js';
const CATEGORIES = ['Shopping', 'Maintenance', 'Scheduling', 'Pet', 'Important Dates', 'General'];

async function callHaiku(prompt: string, apiKey: string): Promise<string> {
  const t = anthropicTarget(apiKey, 'claude-haiku-5-5');
  const res = await fetch(t.url, {
    method: 'POST',
    headers: t.headers,
    body: JSON.stringify({ model: t.model, max_tokens: 512, messages: [{ role: 'user', content: prompt }] }),
  });
  const data = await res.json() as any;
  if (!res.ok) throw new Error(data?.error?.message || `Claude API ${res.status}`);
  return data?.content?.[0]?.text || '';
}

async function callGemini(prompt: string, apiKey: string): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 512 },
      }),
    }
  );
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini ${res.status}: ${errText.slice(0, 150)}`);
  }
  const data = await res.json();
  return data.candidates?.[0]?.content?.parts?.[0]?.text || '';
}

async function callAI(prompt: string, anthropicKey: string | undefined, geminiKey: string | undefined, householdId?: string): Promise<string> {
  const viaSubscription = await tryBridge(householdId, prompt);
  if (viaSubscription) return viaSubscription;
  const viaCheapModel = await tryCheapModel(prompt, 512);
  if (viaCheapModel) return viaCheapModel;
  if (anthropicKey) {
    try {
      return await callHaiku(prompt, anthropicKey);
    } catch (e: any) {
      if (!geminiKey) throw e;
      console.warn('Claude failed, trying Gemini:', e.message);
    }
  }
  if (geminiKey) return await callGemini(prompt, geminiKey);
  throw new Error('No working AI model configurations found.');
}

async function getRecentTasks(householdId: string, limit = 20) {
  const value = await dbGet('household_tasks', householdId);
  if (!value || !Array.isArray(value)) return [];
  return filterVisibleFamilyItems(value, null).filter((t: any) => !t.completed).slice(0, limit);
}

function isDuplicate(incoming: string, existing: any[]): boolean {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const a = norm(incoming);
  return existing.some(t => { const b = norm(t.text || t.name || ''); return a === b || a.includes(b) || b.includes(a); });
}

const ENRICH_PROMPT = (item: object, existingTasks: any[], familyMembers: string[]) => `
${HERMES_PERSONA}
Enrich and validate this incoming item before saving.

INCOMING ITEM:
${JSON.stringify(item, null, 2)}

EXISTING OPEN TASKS (dedup check):
${existingTasks.map((t: any) => `- [${t.person}] ${t.text}`).join('\n') || 'none'}

FAMILY MEMBERS: ${familyMembers.join(', ')}
CATEGORIES: ${CATEGORIES.join(', ')}

Return ONLY valid JSON (no markdown):
{
  "action": "save" | "skip",
  "reason": "why skip if skipping",
  "enriched": {
    "text": "cleaner, more actionable phrasing",
    "person": "best family member",
    "priority": "High" | "Medium" | "Low",
    "category": "one of the categories",
    "dueEstimate": "Today" | "This Week" | "This Month" | "No Deadline",
    "secretaryNote": "optional short context note or empty string"
  }
}

Rules: skip if very similar task exists. Default to the first family member for maintenance/car, the second for scheduling, unless the item clearly names someone else.
`.trim();

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method === 'GET') return j({ ok: true, agent: 'Hermes', status: 'ready' });
  if (req.method !== 'POST') return j({ error: 'Method not allowed' }, 405);

  const rawBody = await req.json().catch(() => ({})) as any;
  const token = webhookToken(req, rawBody?.token, 'secretary');
  const householdId = await resolveHouseholdIdByWebhookToken(token);
  if (!householdId) return j({ error: 'Unauthorized' }, 401);

  const { anthropicKey, geminiKey } = await resolveAiKeys(householdId);

  const rl = await checkRateLimit(householdId, 'secretary', 30);
  if (!rl.allowed) return j({ error: `Rate limit exceeded, try again in ${rl.retryAfterSeconds}s` }, 429);

  const parsed = parseBody(SecretaryBodySchema, rawBody);
  if (!parsed.ok) return j({ error: parsed.error }, 400);
  const { item, type, familyMembers } = parsed.data;
  const members: string[] = Array.isArray(familyMembers) && familyMembers.length > 0
    ? familyMembers
    : ['Family', 'General'];

  try {
    const existingTasks = await getRecentTasks(householdId);

    const text = String(item.text || item.name || '');
    if (isDuplicate(text, existingTasks)) return j({ action: 'skip', reason: 'Duplicate detected locally', item });

    const raw = await callAI(ENRICH_PROMPT(item, existingTasks, members), anthropicKey, geminiKey, householdId);
    const clean = raw.replace(/```json?\\s*/gi, '').replace(/```/g, '').trim();
    // JSON mode input gating: validate the LLM's parsed JSON output against a
    // schema before trusting its shape. The regex strip (above) removes
    // markdown fences; this zod pass catches malformed or oversized payloads
    // and prevents injection of unexpected keys into the saved item.
    const parsedResult = parseBody(SecretaryParseSchema, JSON.parse(clean));
    if (!parsedResult.ok) return j({ action: 'save', item, secretaryError: parsedResult.error });
    const result = parsedResult.data;

    if (result.action === 'skip') return j({ action: 'skip', reason: result.reason, item });

    const enriched = { ...item, ...result.enriched, secretaryNote: result.enriched?.secretaryNote || '' };
    return j({ action: 'save', item: enriched });
  } catch (e: any) {
    return j({ action: 'save', item, secretaryError: e?.message });
  }
}
