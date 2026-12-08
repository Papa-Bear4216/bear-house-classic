export const config = { runtime: 'edge' };

import { anthropicTarget } from './_anthropicEndpoint.js';
import { resolveHouseholdId, resolveCallerMember, dbGetHermesModelTier, dbLogHermesRepair } from './_db.js';
import { resolveAiKeys } from './_aiKeys.js';
import { checkRateLimit } from './_rateLimit.js';
import { parseBody, ChatBodySchema } from './_schemas.js';
import { json as j, serverError } from './_responseHelpers.js';

import { handleCorsPreflight } from './_cors.js';
import { GEMINI_MODEL as DEFAULT_GEMINI_MODEL, HERMES_SYSTEM_PROMPT } from './_aiModels.js';
import { handleStreamingChat } from './_streamChat.js';
import { guardUnbackedSuccess } from './_claimGuard.js';
import { HERMES_TOOLS, isValidCall, sanitizeToolParams, type ToolDefinition } from './_hermesTools.js';
import { buildHermesContext } from './_hermesContext.js';
import { resolveHermesModel } from './_hermesRouting.js';
import { coerceGeminiArgs, geminiThinkingConfig, toGeminiFunctionDeclarations } from './_geminiTools.js';
import { claudeFailureText, geminiFailureText, GEMINI_KEY_MISSING } from './_providerErrors.js';
import { isGeminiModel } from '../src/lib/hermesModels.js';
import { stripUnverifiedClaims } from '../src/lib/hermesTruth.js';

export { HERMES_SYSTEM_PROMPT } from './_aiModels.js';

const TEXT_FOLLOWUP = [
  'The previous draft returned tool calls and no answer the user can read.',
  'Answer the latest user message in plain text, including which model you are if they asked.',
  'Do not say any record was saved, added, updated, or completed. The app verifies writes separately.',
  'Only mention household items that appear in the live data.',
].join(' ');

/** When a provider returns tools and no text, ask once more for the real answer. */
export async function ensureAnswerText(
  text: string,
  actionCount: number,
  refill: () => Promise<string>,
): Promise<string> {
  if (text.trim() || actionCount === 0) return text;
  try {
    const next = stripUnverifiedClaims(await refill());
    return next.trim() || text;
  } catch (err) {
    console.warn('[chat] text follow-up failed', err instanceof Error ? err.message : err);
    return text;
  }
}

// --- Model catalog (verified 2026-09-25). Next model deprecation = edit here. ---
// NOTE: these are now also exported from _aiModels.js as the single source of
// truth for briefing.ts/secretary.ts. Keep them in sync when deprecating models.
// const CLAUDE_MODELS = {
//   haiku: 'claude-haiku-5-5',
//   sonnet: 'claude-sonnet-5-5',
// } as const;
const GEMINI_MODEL = DEFAULT_GEMINI_MODEL;
const PROVIDER_TIMEOUT_MS = 30_000;
// Three days of meals plus their shopping items needs more than a handful of calls.
export const MAX_ACTIONS_PER_TURN = 24;

export const NON_ADMIN_ALLOWED_TOOLS = new Set([
  'addTask',
  'completeTask',
  'uncompleteTask',
  'deleteTask',
  'updateTask',
  'addShopping',
  'completeShoppingItem',
  'updateShopping',
  'addAppointment',
  'updateAppointment',
  'addPromise',
  'completePromise',
  'logEmotion',
  'genericAction',
  'setMealPlan',
  'markMealCooked',
  'planMeals',
  'addMealsToShopping',
  'saveHouseholdBatch',
  'queryHousehold',
]);

type ChatMessage = { role: string; content: string };

class ProviderError extends Error {
  status: number;
  detail: string;
  constructor(message: string, status: number, detail = '') {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

// --- Prompt caching (Anthropic) ---
// The system prompt is large and mostly static within a chat session
// (persona, action catalog, memory facts, member list). Marking it as a
// cacheable block means repeat turns are served from the prompt cache:
// cached input tokens bill at ~10% of the base rate and respond faster.
// The first unique system string per ~5min window costs 1.25x (cache
// write); prompts under 1024 tokens simply don't cache — no error, no
// behavior change. No beta header needed; prompt caching is GA.
// Follow-up for higher hit rates: have the client split its system prompt
// into a stable prefix and a dynamic suffix (tasks/weather) as two blocks,
// with the breakpoint between them.
export interface HermesActionPayload {
  type: string;
  params: Record<string, any>;
}

export function buildClaudeRequestBody(
  model: string,
  system: string,
  messages: ChatMessage[],
  maxTokens: number,
  jsonMode: boolean,
  tools?: ToolDefinition[],
): Record<string, unknown> {
  const toolsWithCache = tools && tools.length > 0
    ? tools.map((t, idx) => idx === tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t)
    : undefined;

  return {
    model,
    max_tokens: maxTokens,
    system: [
      { type: 'text', text: system, cache_control: { type: 'ephemeral' } },
    ],
    messages,
    ...(toolsWithCache ? { tools: toolsWithCache } : {}),
    ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
  };
}

async function callClaude(
  messages: ChatMessage[],
  system: string,
  apiKey: string,
  model: string,
  maxTokens: number,
  jsonMode: boolean,
  tools?: ToolDefinition[],
  allowedTools: Set<string> = new Set(),
  isAdmin: boolean = true,
): Promise<{
  text: string;
  actions: HermesActionPayload[];
  stopReason: string | null;
  usage: { cacheRead: number; cacheCreated: number };
  truncated: boolean;
  droppedActions: number;
}> {
  const target = anthropicTarget(apiKey, model);
  const res = await fetch(target.url, {
    method: 'POST',
    headers: target.headers,
    body: JSON.stringify(buildClaudeRequestBody(target.model, system, messages, maxTokens, jsonMode, tools)),
    signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new ProviderError(`Claude ${res.status}`, res.status, errText.slice(0, 300));
  }
  const data = (await res.json()) as any;
  const content = Array.isArray(data?.content) ? data.content : [];
  const stopReason = data?.stop_reason ?? null;
  const truncated = stopReason === 'max_tokens';
  const lastBlock = content[content.length - 1];
  const dropLast = truncated && lastBlock?.type === 'tool_use';
  const usable = dropLast ? content.slice(0, -1) : content;
  let droppedActions = 0;
  if (dropLast) droppedActions += 1;
  const candidateBlocks = usable.filter((b: any) => b?.type === 'tool_use' && typeof b.name === 'string');
  if (tools && tools.length > 0 && candidateBlocks.length === 0) {
    // Diagnostic: tools were offered but the model returned none. Helps tell a provider/gateway
    // that drops `tools` apart from a model that simply answered in text.
    console.warn('[chat] tools offered, none returned', {
      host: new URL(target.url).host,
      stopReason,
      blockTypes: content.map((b: any) => b?.type),
      toolCount: tools.length,
    });
  }

  const actions: HermesActionPayload[] = [];
  for (const b of candidateBlocks) {
    if (actions.length >= MAX_ACTIONS_PER_TURN) {
      droppedActions += 1;
      continue;
    }
    const raw = b.input;
    const input = raw === undefined ? {} : raw;
    if (isValidCall(b.name, input, allowedTools, isAdmin)) {
      actions.push({
        type: b.name,
        params: sanitizeToolParams(b.name, (input && typeof input === 'object') ? (input as Record<string, unknown>) : {}),
      });
    } else {
      droppedActions += 1;
    }
  }

  const text = content
    .filter((b: any) => b?.type === 'text' && typeof b.text === 'string')
    .map((b: any) => b.text)
    .join('');

  const usage = data?.usage ?? {};
  return {
    text,
    actions,
    stopReason,
    truncated,
    droppedActions,
    usage: {
      cacheRead: usage?.cache_read_input_tokens ?? 0,
      cacheCreated: usage?.cache_creation_input_tokens ?? 0,
    },
  };
}

async function callGemini(
  messages: ChatMessage[],
  system: string,
  apiKey: string,
  model: string,
  maxTokens: number,
  jsonMode: boolean,
  tools?: ToolDefinition[],
  allowedTools: Set<string> = new Set(),
  isAdmin: boolean = true,
): Promise<{ text: string; actions: HermesActionPayload[]; truncated: boolean; droppedActions: number; toolsDegraded?: boolean }> {
  // Gemini requires strictly alternating user/model turns; merge consecutive same-role messages
  const geminiMessages: ChatMessage[] = [];
  for (const m of messages) {
    if (geminiMessages.length > 0 && geminiMessages[geminiMessages.length - 1].role === m.role) {
      geminiMessages[geminiMessages.length - 1].content += `\n\n${m.content}`;
    } else {
      geminiMessages.push({ ...m });
    }
  }

  const contents = geminiMessages.map(m => ({
    role: m.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: m.content }],
  }));

  const functionDeclarations = tools && tools.length > 0
    ? toGeminiFunctionDeclarations(tools)
    : undefined;
  const thinking = geminiThinkingConfig(model);

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: system ? { parts: [{ text: system }] } : undefined,
        contents,
        ...(functionDeclarations ? {
          tools: [{ functionDeclarations }],
          toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        } : {}),
        generationConfig: {
          maxOutputTokens: maxTokens,
          ...(thinking ? { thinkingConfig: thinking } : {}),
          ...(jsonMode ? { responseMimeType: 'application/json' } : {}),
        },
      }),
      signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    // Only drop tools when Gemini rejects the declarations themselves. A thinking
    // or auth 400 must not silently turn a meal-plan request into plain text.
    if (res.status === 400 && functionDeclarations && /schema|functionDeclaration|parameters|tool/i.test(errText)) {
      console.warn('[Gemini] Tool schema rejected with 400, downgrading to text-only:', errText.slice(0, 200));
      const fallback = await callGemini(messages, system, apiKey, model, maxTokens, jsonMode, undefined, allowedTools, isAdmin);
      return { ...fallback, toolsDegraded: true };
    }
    throw new ProviderError(`Gemini ${res.status}`, res.status, errText.slice(0, 300));
  }
  const data = (await res.json()) as any;
  const candidate = data?.candidates?.[0];
  const finishReason = candidate?.finishReason;
  const truncated = finishReason === 'MAX_TOKENS';
  const parts = Array.isArray(candidate?.content?.parts)
    ? candidate.content.parts
    : [];
  const text = parts
    .filter((p: any) => typeof p?.text === 'string' && p.thought !== true)
    .map((p: any) => p.text)
    .join('');

  let droppedActions = 0;
  if (finishReason === 'MALFORMED_FUNCTION_CALL' || finishReason === 'SAFETY' || finishReason === 'RECITATION') {
    droppedActions += 1;
  }
  const actions: HermesActionPayload[] = [];
  for (const p of parts) {
    if (p?.functionCall && typeof p.functionCall.name === 'string') {
      if (actions.length >= MAX_ACTIONS_PER_TURN) {
        droppedActions += 1;
        continue;
      }
      const name = p.functionCall.name;
      const args = coerceGeminiArgs(p.functionCall.args);
      if (isValidCall(name, args, allowedTools, isAdmin)) {
        actions.push({
          type: name,
          params: sanitizeToolParams(name, (args && typeof args === 'object') ? (args as Record<string, unknown>) : {}),
        });
      } else {
        droppedActions += 1;
      }
    }
  }
  return { text, actions, truncated, droppedActions };
}

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') return j({ error: 'Method not allowed' }, 405);

  // Route streaming requests to the SSE handler early (before auth + body
  // parse) so the client gets a streaming response without the non-streaming
  // path doing duplicate work. Accept: text/event-stream is the signal.
  const accept = req.headers.get('accept') || '';
  if (accept.includes('text/event-stream') || accept.includes('*/*')) {
    const streamMode = req.headers.get('x-stream') === 'true'
      || new URL(req.url).searchParams.get('stream') === 'true'
      || accept.includes('text/event-stream');
    if (streamMode) {
      return handleStreamingChat(req);
    }
  }

  const authHeader = req.headers.get('authorization') || '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '');
  let caller: Awaited<ReturnType<typeof resolveCallerMember>> = null;
  let callerError = false;
  if (accessToken) {
    try {
      caller = await resolveCallerMember(accessToken);
    } catch (e) {
      callerError = true;
      console.error('[Chat] resolveCallerMember failed:', e);
    }
  }
  let householdId = caller?.householdId ?? null;
  let fallbackError = false;
  if (!householdId && accessToken) {
    try {
      householdId = await resolveHouseholdId(accessToken);
    } catch (e) {
      fallbackError = true;
      console.error('[Chat] resolveHouseholdId fallback failed:', e);
    }
  }
  if (!householdId) {
    if (callerError || fallbackError) {
      return j({ error: 'Database unavailable. Please try again shortly.' }, 503);
    }
    return j({ error: 'Unauthorized' }, 401);
  }
  const callerRole = caller?.role ?? 'child'; // least privilege on lookup failure
  const isAdmin = callerRole === 'admin' || callerRole === 'superadmin';
  const canControlDevices = caller?.canControlDevices ?? isAdmin;

  const rl = await checkRateLimit(householdId, 'chat', 30);
  if (!rl.allowed) return j({ error: `Rate limit exceeded, try again in ${rl.retryAfterSeconds}s` }, 429);

  const rawBody = await req.json().catch(() => ({}));
  const parsed = parseBody(ChatBodySchema, rawBody);
  if (!parsed.ok) return j({ error: parsed.error }, 400);
  const { prompt, messages: msgArray, system, clientSnapshot, surface, currentModule, maxTokens, model, format, outputSchema, enableTools, neutralMode, role: requestedRole, memberId } = parsed.data;

  if (surface === 'kids-monster' && (
    callerRole !== 'child' || !caller || !memberId || memberId !== caller.memberId || requestedRole !== 'child'
  )) {
    return j({ error: 'Forbidden: invalid sealed Monster Hermes identity.' }, 403);
  }

  // Tools are opt-in for Hermes Chat callers (`enableTools: true`) to prevent token overhead
  // and unexpected tool calling on general text-completion endpoints.
  const useTools = surface !== 'kids-monster' && enableTools === true && format !== 'json' && !outputSchema;
  const tools = useTools ? HERMES_TOOLS : undefined;
  const tokens = maxTokens || (useTools ? 1024 : 512);
  const messages: ChatMessage[] = (msgArray || [{ role: 'user', content: prompt || '' }])
    .map(m => ({ role: m.role || 'user', content: (m.content || '').trim() }))
    .filter(m => m.content.length > 0);

  while (messages.length > 0 && messages[0].role !== 'user') {
    messages.shift();
  }
  while (messages.length > 0 && messages[messages.length - 1].role === 'assistant') {
    messages.pop();
  }

  if (!messages.length) {
    return j({ error: 'No non-empty messages provided.' }, 400);
  }

  const isChild = callerRole === 'child' || requestedRole === 'child';
  const effectiveIsAdmin = isAdmin && !isChild;
  const effectiveCanControl = canControlDevices && !isChild;

  let scopedTools = tools?.filter((t) => {
    if (t.name === 'controlDevice' || t.name === 'discoverSmartHome') return effectiveCanControl;
    if (!effectiveIsAdmin) return NON_ADMIN_ALLOWED_TOOLS.has(t.name);
    return true;
  });
  let allowedTools = new Set(scopedTools?.map((t) => t.name) || []);

  // JSON output mode: when `format: 'json'` or a non-empty `outputSchema` is
  // requested, constrain the LLM to emit machine-parseable JSON. Claude gets
  // `response_format: { type: 'json_object' }`; Gemini gets
  // `responseMimeType: 'application/json'`.
  const wantJson = !!(format === 'json' || outputSchema);
  const jsonHint = outputSchema
    ? `\n\nYou must return valid JSON matching this shape:\n${outputSchema}\nNo other keys.`
    : '';
  const neutralHint = (neutralMode && !isChild)
    ? `\n\n[Hermes Neutral Co-Parent Mode Active]:
You are acting as an objective, conflict-deescalating co-parenting communication assistant.
Adhere strictly to the BIFF communication standard (Brief, Informative, Friendly, Firm):
- Focus 100% on child logistics, schedules, needs, and well-being.
- Strip away accusations, blame, emotional digs, sarcasm, and past marital grievances.
- Keep tone neutral, respectful, constructive, and firm.
- Never take sides or validate hostile language. Convert hostile questions into clear, polite yes/no or logistical proposals.`
    : '';
  const childSafetyHint = isChild
    ? `\n\n[Child Safety Persona Active]:
The current user is a child member of the family. Keep answers age-appropriate, encouraging, and supportive. If the user mentions feeling in danger, self-harm, or abuse, immediately encourage reaching out to a trusted adult or crisis support (988). Do not discuss household finances, billing, or parental legal disagreements.`
    : '';
  let baseSystem = system || HERMES_SYSTEM_PROMPT;
  if (isChild && system) {
    baseSystem = baseSystem.replace(/(\b(?:finance|budget|billing|bills|bank|account|transaction)s?\b[^\n]*)/gi, '[REDACTED]');
  }
  let effectiveSystem = baseSystem + jsonHint + neutralHint + childSafetyHint;

  // The household's self-serve tier toggle (api/hermes-model.ts) picks the
  // Claude model. An explicit `model` in the request still overrides it.
  // The getter itself defaults to 'haiku'; the extra guards are belt-and-braces.
  const tier = await dbGetHermesModelTier(householdId).catch(() => 'haiku' as const);
  const lastUserMsg = [...messages].reverse().find(m => m.role === 'user')?.content || prompt || '';
  const chosenModel = resolveHermesModel(lastUserMsg, model, tier);
  let memoryFactsCount = 0;
  if (surface) {
    const context = await buildHermesContext({
      householdId,
      viewerMemberId: caller?.memberId ?? null,
      callerRole,
      canControlDevices: effectiveCanControl,
      surface,
      currentModule,
      clientSnapshot: surface === 'kids-monster' ? undefined : clientSnapshot,
      sealedPersona: surface === 'kids-monster' ? system : undefined,
      enableTools: useTools,
      neutralMode: neutralMode === true,
      requestedRole,
      modelId: chosenModel,
    });
    effectiveSystem = context.system + jsonHint;
    scopedTools = context.tools;
    allowedTools = new Set(context.tools.map((tool) => tool.name));
    memoryFactsCount = context.memoryCount;
  }
  const hermesMeta = {
    surface: surface || 'api',
    model: chosenModel,
    memoryFacts: memoryFactsCount,
    toolsCount: scopedTools?.length || 0,
  };

  const { anthropicKey, geminiKey } = await resolveAiKeys(householdId);
  if (!anthropicKey && !geminiKey) return serverError('API key not configured.', 'chat');

  const wantsGemini = isGeminiModel(chosenModel);
  if (wantsGemini && !geminiKey) return j({ error: GEMINI_KEY_MISSING }, 503);

  let usedGeminiFallback = false;
  let fallbackNotice: string | undefined;
  let geminiModel = wantsGemini ? chosenModel : GEMINI_MODEL;
  if (!wantsGemini && anthropicKey) {
    try {
      const { text, actions, stopReason, usage, truncated, droppedActions } = await callClaude(
        messages, effectiveSystem, anthropicKey, chosenModel, tokens, wantJson, scopedTools, allowedTools, effectiveIsAdmin
      );
      if (!text && actions.length === 0) {
        if (droppedActions > 0) {
          await dbLogHermesRepair(householdId, {
            surface: surface || 'api', issueType: 'tool_degraded',
            detail: `${droppedActions} tool action${droppedActions === 1 ? '' : 's'} ${droppedActions === 1 ? 'was' : 'were'} rejected or truncated by validation.`,
            actionTaken: 'Returned a text explanation instead of reporting rejected actions as successful',
            success: false,
          });
          return j({
            text: 'I attempted to perform an action, but it could not be validated or was cut off.',
            actions: [],
            hermesMeta: { ...hermesMeta, droppedActions },
            truncated: true,
            droppedActions,
          });
        }
        // Never return a silent 200 with empty text and no actions — surface it as a 502 so clients can retry.
        return j(
          { error: stopReason ? `Model returned no text (stop_reason=${stopReason}).` : 'Model returned no text.' },
          502,
        );
      }
      if (droppedActions > 0) {
        await dbLogHermesRepair(householdId, {
          surface: surface || 'api', issueType: 'tool_degraded',
          detail: `${droppedActions} tool action${droppedActions === 1 ? '' : 's'} were rejected or truncated by validation.`,
          actionTaken: 'Returned only validated actions',
          success: false,
        });
      }
      const answered = wantJson ? text : await ensureAnswerText(text, actions.length, async () => {
        const again = await callClaude(
          messages, `${effectiveSystem}\n\n${TEXT_FOLLOWUP}`, anthropicKey, chosenModel,
          Math.min(tokens, 1024), false, undefined, allowedTools, effectiveIsAdmin,
        );
        return again.text;
      });
      const guardedC = guardUnbackedSuccess(answered, { toolsOffered: !!(scopedTools && scopedTools.length), actionCount: actions.length, droppedActions });
      if (guardedC.guarded) console.warn('[chat] reply claimed success with no action; replaced');
      return j({
        text: guardedC.text,
        hermesMeta: { ...hermesMeta, ...(guardedC.guarded ? { unbackedClaim: true } : {}), ...(droppedActions > 0 ? { droppedActions } : {}) },
        ...(useTools ? { actions } : (actions.length > 0 ? { actions } : {})),
        model: chosenModel,
        ...(wantJson ? { format: 'json' } : {}),
        ...(truncated ? { truncated: true } : {}),
        ...(droppedActions > 0 ? { droppedActions } : {}),
        // Observability for the prompt-cache win: present only when the
        // provider actually cached something, so old clients ignore it.
        ...(usage.cacheRead || usage.cacheCreated ? { cache: usage } : {}),
      });
    } catch (e: any) {
      const status = e instanceof ProviderError ? e.status : 0;
      const detail = e instanceof ProviderError ? e.detail : (e?.message || '');
      console.error('[Chat] Claude provider error:', status, detail);
      if (!geminiKey) {
        const message = claudeFailureText(status, detail, false);
        if (status) return j({ error: message }, status);
        return serverError(message, 'chat:claude', e);
      }
      usedGeminiFallback = true;
      fallbackNotice = claudeFailureText(status, detail, true);
      geminiModel = GEMINI_MODEL;
    }
  }

  // Gemini is the selected model, the only configured provider, or the fallback
  // after Claude failed (quota, rate limit, credit, or any other provider error).
  try {
    const { text, actions, truncated, droppedActions, toolsDegraded } = await callGemini(
      messages, effectiveSystem, geminiKey!, geminiModel, tokens, wantJson, scopedTools, allowedTools, effectiveIsAdmin
    );
    if (!text && actions.length === 0) {
      if (droppedActions > 0) {
        await dbLogHermesRepair(householdId, {
          surface: surface || 'api', issueType: 'tool_degraded',
          detail: `${droppedActions} Gemini tool action${droppedActions === 1 ? '' : 's'} ${droppedActions === 1 ? 'was' : 'were'} rejected or truncated by validation.`,
          actionTaken: 'Returned a text explanation instead of reporting rejected actions as successful',
          success: false,
        });
        return j({
          text: 'I attempted to perform an action, but it could not be validated or was cut off.',
          actions: [],
          ...(fallbackNotice ? { notice: fallbackNotice } : {}),
          hermesMeta: { ...hermesMeta, model: geminiModel, droppedActions, ...(toolsDegraded ? { toolsDegraded: true } : {}) },
          truncated: true,
          droppedActions,
        });
      }
      return j({ error: 'Model returned no text.' }, 502);
    }
    if (usedGeminiFallback || toolsDegraded || droppedActions > 0) {
      await dbLogHermesRepair(householdId, {
        surface: surface || 'api',
        issueType: 'tool_degraded',
        detail: `providerFallback=${usedGeminiFallback}; toolsDegraded=${!!toolsDegraded}; droppedActions=${droppedActions}; model=${geminiModel}`,
        actionTaken: usedGeminiFallback && !toolsDegraded && droppedActions === 0
          ? 'Recovered the turn with the configured Gemini fallback'
          : 'Returned a response with available provider and validated actions',
        success: usedGeminiFallback && !toolsDegraded && droppedActions === 0,
      });
    }
    const answeredG = wantJson ? text : await ensureAnswerText(text, actions.length, async () => {
      const again = await callGemini(
        messages, `${effectiveSystem}\n\n${TEXT_FOLLOWUP}`, geminiKey!, geminiModel,
        Math.min(tokens, 1024), false, undefined, allowedTools, effectiveIsAdmin,
      );
      return again.text;
    });
    const guardedG = guardUnbackedSuccess(answeredG, { toolsOffered: !!(scopedTools && scopedTools.length) && !toolsDegraded, actionCount: actions.length, droppedActions });
    if (guardedG.guarded) console.warn('[chat] gemini reply claimed success with no action; replaced');
    return j({
      text: guardedG.text,
      hermesMeta: { ...hermesMeta, ...(guardedG.guarded ? { unbackedClaim: true } : {}), model: geminiModel, ...(toolsDegraded ? { toolsDegraded: true } : {}), ...(droppedActions > 0 ? { droppedActions } : {}) },
      ...(useTools ? { actions } : (actions.length > 0 ? { actions } : {})),
      ...(fallbackNotice ? { notice: fallbackNotice } : {}),
      model: geminiModel,
      ...(wantJson ? { format: 'json' } : {}),
      ...(truncated ? { truncated: true } : {}),
      ...(droppedActions > 0 ? { droppedActions } : {}),
      ...(toolsDegraded ? { toolsDegraded: true } : {}),
    });
  } catch (e: any) {
    console.error('[Chat] Gemini provider error:', e?.message || e);
    const status = e instanceof ProviderError ? e.status : 0;
    const detail = e instanceof ProviderError ? e.detail : (e?.message || '');
    const http = status === 429 || status === 503 ? status : 502;
    return j({ error: geminiFailureText(status, detail) }, http);
  }
}
