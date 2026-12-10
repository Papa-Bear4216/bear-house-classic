/**
 * Row shapes for the Hermes tables. The repo has no generated Database type
 * file; these match supabase/migrations/20261208120000_hermes_pickups_phase1.sql
 * unless a type names another migration.
 * A test fails if a table listed here is missing from those migrations.
 */

export interface HermesSettingsRow {
  household_id: string;
  timezone: string | null;
  pass_cadence: 'nightly';
  autonomy: 'safe_auto' | 'ask_first' | 'quiet';
  minors_cloud: 'masked' | 'local_only' | 'off';
  shared_lists_from_private_sources: boolean;
  local_model_enabled: boolean;
  daily_token_cap: number;
  created_at: string;
  updated_at: string;
}

export interface HermesMemberSettingsRow {
  member_id: string;
  household_id: string;
  email_visibility: 'owner' | 'household';
  morning_push: boolean;
  morning_push_local_time: string;
  private_mode: boolean;
  on_device_unsure: 'cloud' | 'ask' | 'never';
  raw_email_retention: 'purge_after_extract' | 'keep_24h' | 'keep_7d';
  own_page_access: 'by_role' | 'on' | 'off';
  created_at: string;
  updated_at: string;
}

export interface HermesSourceRow {
  id: string;
  household_id: string;
  source_key: string;
  owner_member_id: string | null;
  status: 'ok' | 'needs_reconnect' | 'off';
  label: string | null;
  blurb: string | null;
  risk_ceiling: 'micro' | 'standard' | 'careful' | 'deep_risky';
  updated_at: string;
}

export interface HermesSourceCursorRow {
  id: string;
  household_id: string;
  source_key: string;
  owner_member_id: string | null;
  cursor: string;
  updated_at: string;
}

export interface HermesObservationRow {
  id: string;
  household_id: string;
  source_key: string;
  owner_member_id: string;
  visibility: 'owner' | 'household' | 'parents';
  external_id: string;
  title: string | null;
  body: string | null;
  link: string | null;
  observed_at: string;
  raw_purged_at: string | null;
  created_at: string;
}

export interface HermesRunRow {
  id: string;
  household_id: string;
  local_day: string;
  status: 'running' | 'ok' | 'partial' | 'paused' | 'error';
  started_at: string;
  finished_at: string | null;
  lease_owner: string | null;
  lease_expires_at: string | null;
  time_budget_ms: number;
  resume_first: boolean;
}

export interface HermesActionRow {
  id: string;
  household_id: string;
  owner_member_id: string;
  run_id: string | null;
  observation_id: string | null;
  visibility: 'owner' | 'household' | 'parents';
  shared_at: string | null;
  shared_by: string | null;
  action_type: string;
  decision: 'auto' | 'proposal' | 'approved' | 'rejected' | 'undone';
  confidence: number | null;
  verified: boolean;
  payload: Record<string, unknown>;
  undo_payload: Record<string, unknown> | null;
  evidence: Record<string, unknown>;
  target_key: string | null;
  target_item_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface HermesDigestRow {
  id: string;
  household_id: string;
  member_id: string;
  run_id: string | null;
  local_day: string;
  headline: string;
  lines: unknown[];
  push_after: string | null;
  push_attempts: number;
  pushed_at: string | null;
  created_at: string;
}

export interface HermesModelCallRow {
  id: string;
  household_id: string;
  run_id: string | null;
  lane: string;
  model: string;
  status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  token_source: 'reported' | 'estimated' | null;
  created_at: string;
}

export interface HermesCircuitRow {
  household_id: string;
  scope: string;
  strikes: number;
  open_until: string | null;
  last_status: string | null;
  updated_at: string;
}

export interface HermesSharedListRow {
  id: string;
  household_id: string;
  list_key: 'shopping' | 'meals' | 'pantry';
  item_id: string;
  owner_member_id: string;
  source_action_id: string | null;
  added_by: string;
  created_at: string;
}

export type HermesVisibility = 'owner' | 'household' | 'parents';

export type HermesChatRunStatus = 'active' | 'waiting' | 'completed' | 'failed' | 'cancelled';

export type HermesChatRunWaitReason = 'approval' | 'information' | 'schedule' | 'dependency' | 'error';

/** supabase/migrations/20261210190000_hermes_chat_runs.sql */
export interface HermesChatRunRow {
  id: string;
  household_id: string;
  owner_member_id: string;
  visibility: HermesVisibility;
  goal: string;
  status: HermesChatRunStatus;
  wait_reason: HermesChatRunWaitReason | null;
  current_step: number;
  pending_work: unknown[];
  blocker: Record<string, unknown> | null;
  resume_after: string | null;
  iteration_count: number;
  tool_call_count: number;
  last_error: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export type HermesRunStepStatus =
  | 'planned'
  | 'awaiting_approval'
  | 'executing'
  | 'verified'
  | 'rejected'
  | 'failed'
  | 'skipped';

/** supabase/migrations/20261210190000_hermes_chat_runs.sql */
export interface HermesRunStepRow {
  id: string;
  run_id: string;
  household_id: string;
  owner_member_id: string;
  step_index: number;
  attempt: number;
  idempotency_key: string;
  tool_name: string | null;
  tool_input: Record<string, unknown> | null;
  status: HermesRunStepStatus;
  action_id: string | null;
  result: Record<string, unknown> | null;
  error_code: string | null;
  error_message: string | null;
  started_at: string | null;
  finished_at: string | null;
  created_at: string;
}

/** evidence.origin on hermes_actions rows created by the chat executor. */
export const HERMES_CHAT_ORIGIN = 'hermes_chat';

export const HERMES_TABLES = [
  'hermes_settings',
  'hermes_member_settings',
  'hermes_sources',
  'hermes_source_cursors',
  'hermes_observations',
  'hermes_runs',
  'hermes_chat_runs',
  'hermes_run_steps',
  'hermes_actions',
  'hermes_digests',
  'hermes_model_calls',
  'hermes_circuit',
  'hermes_shared_lists',
] as const;
