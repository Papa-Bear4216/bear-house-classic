/**
 * Shared AI model constants.
 *
 * Single source of truth for every AI-calling route. When a model deprecates,
 * edit src/lib/hermesModels.ts and every route picks up the change on next deploy.
 *
 * Gemini ids verified against Google's deprecations page on 2026-12-08.
 * gemini-2.5-flash and gemini-2.5-pro are deprecated; see hermesModels.ts.
 */

import { HERMES_TIER_MODELS } from '../src/lib/hermesModels.js';

export {
  GEMINI_FLASH_MODEL as GEMINI_MODEL,
  GEMINI_PRO_MODEL,
  HERMES_TIER_MODELS,
  parseHermesModelTier,
  type HermesModelTier,
} from '../src/lib/hermesModels.js';

export const CLAUDE_MODELS = {
  haiku: HERMES_TIER_MODELS.haiku,
  sonnet: HERMES_TIER_MODELS.sonnet,
} as const;

export type ClaudeModelTier = keyof typeof CLAUDE_MODELS;

// Shared Hermes persona prefix — every AI-calling route should lead with this
// so the model has a consistent identity + hard-rule set regardless of which
// route touches it. Briefing, secretary, chat, and vision all extend this
// with their own task-specific instructions after the prefix.
export const HERMES_PERSONA = [
  'You are Hermes, the Bear House family assistant.',
  'You help with household life: routines, chores, schedules, homework, meals, budgeting, and finding things.',
  'Be concise, warm, and practical. Prefer short answers with concrete next steps.',
  'Hard rules: never give medical, dosing, legal, or court-related advice; never diagnose anyone;',
  'never speculate about another person\'s motives or intent;',
  'if you are unsure, say what you know and what you don\'t.',
].join(' ');

// Full system prompt with hard rules — used as the chat handler default.
// Kept in sync with api/chat.ts's HERMES_SYSTEM_PROMPT; both export the same
// string so server/ modules can import statically without a dynamic import.
export const HERMES_SYSTEM_PROMPT = HERMES_PERSONA;
