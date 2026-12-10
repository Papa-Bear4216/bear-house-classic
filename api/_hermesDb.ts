/**
 * Server-only Supabase REST helpers for Hermes Pickups Phase 1 tables.
 * Uses service_role via supabaseRestUrl / supabaseServiceHeaders; Edge-safe fetch only.
 */
import { supabaseRestUrl, supabaseServiceHeaders } from './_db.js';
import type {
  HermesActionRow,
  HermesChatRunRow,
  HermesChatRunStatus,
  HermesCircuitRow,
  HermesDigestRow,
  HermesMemberSettingsRow,
  HermesModelCallRow,
  HermesObservationRow,
  HermesRunRow,
  HermesRunStepRow,
  HermesSettingsRow,
  HermesSharedListRow,
  HermesSourceCursorRow,
  HermesSourceRow,
} from './_hermesTypes.js';

export async function dbGetHermesSettings(householdId: string): Promise<HermesSettingsRow | null> {
  const res = await fetch(
    supabaseRestUrl(`hermes_settings?household_id=eq.${encodeURIComponent(householdId)}&select=*&limit=1`),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesSettings failed: ${res.status}`);
  const rows = (await res.json()) as HermesSettingsRow[];
  return rows[0] ?? null;
}

export async function dbGetHermesMemberSettings(memberId: string): Promise<HermesMemberSettingsRow | null> {
  const res = await fetch(
    supabaseRestUrl(`hermes_member_settings?member_id=eq.${encodeURIComponent(memberId)}&select=*&limit=1`),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesMemberSettings failed: ${res.status}`);
  const rows = (await res.json()) as HermesMemberSettingsRow[];
  return rows[0] ?? null;
}

export async function dbGetHouseholdMemberSettings(householdId: string): Promise<HermesMemberSettingsRow[]> {
  const res = await fetch(
    supabaseRestUrl(`hermes_member_settings?household_id=eq.${encodeURIComponent(householdId)}&select=*`),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHouseholdMemberSettings failed: ${res.status}`);
  return (await res.json()) as HermesMemberSettingsRow[];
}

export async function dbUpsertHermesSource(row: {
  household_id: string;
  source_key: string;
  owner_member_id: string | null;
  status: 'ok' | 'needs_reconnect' | 'off';
  label?: string | null;
  blurb?: string | null;
  risk_ceiling?: 'micro' | 'standard' | 'careful' | 'deep_risky';
}): Promise<HermesSourceRow | null> {
  const res = await fetch(supabaseRestUrl('rpc/hermes_upsert_source'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify({
      p_household_id: row.household_id,
      p_source_key: row.source_key,
      p_owner_member_id: row.owner_member_id,
      p_status: row.status,
      p_label: row.label ?? null,
      p_blurb: row.blurb ?? null,
      p_risk_ceiling: row.risk_ceiling ?? null,
    }),
  });
  if (!res.ok) throw new Error(`dbUpsertHermesSource failed: ${res.status}`);
  return (await res.json()) as HermesSourceRow | null;
}

export async function dbGetHermesSourceCursor(
  householdId: string,
  sourceKey: string,
  ownerMemberId: string | null,
): Promise<HermesSourceCursorRow | null> {
  const ownerFilter = ownerMemberId
    ? `owner_member_id=eq.${encodeURIComponent(ownerMemberId)}`
    : 'owner_member_id=is.null';
  const res = await fetch(
    supabaseRestUrl(
      `hermes_source_cursors?household_id=eq.${encodeURIComponent(householdId)}&source_key=eq.${encodeURIComponent(sourceKey)}&${ownerFilter}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesSourceCursor failed: ${res.status}`);
  const rows = (await res.json()) as HermesSourceCursorRow[];
  return rows[0] ?? null;
}

export async function dbUpsertHermesSourceCursor(
  householdId: string,
  sourceKey: string,
  ownerMemberId: string | null,
  cursor: string,
): Promise<void> {
  const res = await fetch(supabaseRestUrl('rpc/hermes_upsert_source_cursor'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify({
      p_household_id: householdId,
      p_source_key: sourceKey,
      p_owner_member_id: ownerMemberId,
      p_cursor: cursor,
    }),
  });
  if (!res.ok) throw new Error(`dbUpsertHermesSourceCursor failed: ${res.status}`);
}

export async function dbInsertHermesObservation(input: {
  household_id: string;
  source_key: string;
  owner_member_id: string;
  visibility: 'owner' | 'household' | 'parents';
  external_id: string;
  title: string | null;
  body: string | null;
  link: string | null;
  observed_at?: string;
}): Promise<{ row: HermesObservationRow; created: boolean }> {
  const res = await fetch(
    supabaseRestUrl('hermes_observations?on_conflict=household_id,source_key,owner_member_id,external_id'),
    {
      method: 'POST',
      headers: supabaseServiceHeaders({ Prefer: 'resolution=ignore-duplicates,return=representation' }),
      body: JSON.stringify(input),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbInsertHermesObservation failed: ${res.status} ${detail}`);
  }
  const inserted = (await res.json()) as HermesObservationRow[];
  if (inserted[0]) {
    return { row: inserted[0], created: true };
  }

  // Conflict ignored — fetch the existing row so callers get its id.
  const existingRes = await fetch(
    supabaseRestUrl(
      `hermes_observations?household_id=eq.${encodeURIComponent(input.household_id)}&source_key=eq.${encodeURIComponent(input.source_key)}&owner_member_id=eq.${encodeURIComponent(input.owner_member_id)}&external_id=eq.${encodeURIComponent(input.external_id)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!existingRes.ok) throw new Error(`dbInsertHermesObservation lookup failed: ${existingRes.status}`);
  const existing = (await existingRes.json()) as HermesObservationRow[];
  if (!existing[0]) throw new Error('dbInsertHermesObservation: conflict ignored but existing row not found');
  return { row: existing[0], created: false };
}

export async function dbPurgeHermesObservationRaw(observationId: string): Promise<void> {
  const res = await fetch(supabaseRestUrl('rpc/hermes_purge_raw'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify({ p_observation_id: observationId }),
  });
  if (!res.ok) throw new Error(`dbPurgeHermesObservationRaw failed: ${res.status}`);
}

export async function dbFamilyDataUpsertItem(
  householdId: string,
  key: string,
  item: Record<string, unknown>,
  ownerMemberId?: string | null,
): Promise<unknown[]> {
  const res = await fetch(supabaseRestUrl('rpc/family_data_upsert_item'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify({
      p_household_id: householdId,
      p_key: key,
      p_item: item,
      p_owner_member_id: ownerMemberId ?? null,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbFamilyDataUpsertItem failed: ${res.status} ${detail}`);
  }
  return (await res.json()) as unknown[];
}

export async function dbGetHermesCircuit(
  householdId: string,
  scope: string = 'pass',
): Promise<HermesCircuitRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_circuit?household_id=eq.${encodeURIComponent(householdId)}&scope=eq.${encodeURIComponent(scope)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesCircuit failed: ${res.status}`);
  const rows = (await res.json()) as HermesCircuitRow[];
  return rows[0] ?? null;
}

export async function dbUpsertHermesCircuit(row: {
  household_id: string;
  scope: string;
  strikes: number;
  open_until: string | null;
  last_status: string | null;
}): Promise<void> {
  const res = await fetch(supabaseRestUrl('hermes_circuit'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'resolution=merge-duplicates' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`dbUpsertHermesCircuit failed: ${res.status}`);
}

export async function dbInsertHermesModelCall(row: {
  household_id: string;
  run_id: string | null;
  lane: string;
  model: string;
  status: string;
  input_tokens: number | null;
  output_tokens: number | null;
  token_source: 'reported' | 'estimated' | null;
}): Promise<void> {
  const res = await fetch(supabaseRestUrl('hermes_model_calls'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`dbInsertHermesModelCall failed: ${res.status}`);
}

export async function dbGetDailyTokenUsage(householdId: string, sinceIso: string): Promise<number> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_model_calls?household_id=eq.${encodeURIComponent(householdId)}&created_at=gte.${encodeURIComponent(sinceIso)}&select=input_tokens,output_tokens`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetDailyTokenUsage failed: ${res.status}`);
  const rows = (await res.json()) as Array<Pick<HermesModelCallRow, 'input_tokens' | 'output_tokens'>>;
  let total = 0;
  for (const r of rows) {
    total += (r.input_tokens ?? 0) + (r.output_tokens ?? 0);
  }
  return total;
}

export async function dbFamilyDataRemoveItem(
  householdId: string,
  key: string,
  itemId: string,
): Promise<unknown[]> {
  const res = await fetch(supabaseRestUrl('rpc/family_data_remove_item'), {
    method: 'POST',
    headers: supabaseServiceHeaders(),
    body: JSON.stringify({
      p_household_id: householdId,
      p_key: key,
      p_item_id: itemId,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbFamilyDataRemoveItem failed: ${res.status} ${detail}`);
  }
  return (await res.json()) as unknown[];
}

export async function dbInsertHermesAction(
  row: Omit<HermesActionRow, 'id' | 'created_at' | 'updated_at'>,
): Promise<HermesActionRow> {
  const res = await fetch(supabaseRestUrl('hermes_actions'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbInsertHermesAction failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as HermesActionRow[];
  return rows[0];
}

export async function dbUpdateHermesAction(
  actionId: string,
  patch: Partial<Pick<HermesActionRow, 'decision' | 'verified' | 'visibility' | 'shared_at' | 'shared_by' | 'undo_payload' | 'target_key' | 'target_item_id'>>,
): Promise<HermesActionRow | null> {
  const res = await fetch(
    supabaseRestUrl(`hermes_actions?id=eq.${encodeURIComponent(actionId)}`),
    {
      method: 'PATCH',
      headers: supabaseServiceHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) throw new Error(`dbUpdateHermesAction failed: ${res.status}`);
  const rows = (await res.json()) as HermesActionRow[];
  return rows[0] ?? null;
}

export async function dbInsertHermesSharedList(
  row: Omit<HermesSharedListRow, 'id' | 'created_at'>,
): Promise<void> {
  const res = await fetch(supabaseRestUrl('hermes_shared_lists'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'resolution=ignore-duplicates' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`dbInsertHermesSharedList failed: ${res.status}`);
}

export async function dbGetHermesRun(householdId: string, localDay: string): Promise<HermesRunRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_runs?household_id=eq.${encodeURIComponent(householdId)}&local_day=eq.${encodeURIComponent(localDay)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesRun failed: ${res.status}`);
  const rows = (await res.json()) as HermesRunRow[];
  return rows[0] ?? null;
}

export async function dbUpsertHermesRun(
  row: Omit<HermesRunRow, 'id' | 'started_at'> & { started_at?: string },
): Promise<HermesRunRow> {
  const res = await fetch(supabaseRestUrl('hermes_runs?on_conflict=household_id,local_day'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`dbUpsertHermesRun failed: ${res.status}`);
  const rows = (await res.json()) as HermesRunRow[];
  return rows[0];
}

export async function dbListResumeFirstHouseholdIds(): Promise<string[]> {
  const res = await fetch(
    supabaseRestUrl('hermes_runs?status=eq.partial&resume_first=eq.true&select=household_id'),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) return [];
  const rows = (await res.json()) as Array<{ household_id: string }>;
  return [...new Set(rows.map((r) => r.household_id))];
}

export async function dbUpsertHermesDigest(
  row: Omit<HermesDigestRow, 'id' | 'created_at'>,
): Promise<HermesDigestRow> {
  const res = await fetch(supabaseRestUrl('hermes_digests?on_conflict=member_id,local_day'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'resolution=merge-duplicates,return=representation' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) throw new Error(`dbUpsertHermesDigest failed: ${res.status}`);
  const rows = (await res.json()) as HermesDigestRow[];
  return rows[0];
}

export async function dbListHermesActions(
  householdId: string,
  limit = 50,
): Promise<HermesActionRow[]> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_actions?household_id=eq.${encodeURIComponent(householdId)}&order=created_at.desc&limit=${limit}&select=*`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbListHermesActions failed: ${res.status}`);
  return (await res.json()) as HermesActionRow[];
}

export async function dbGetHermesActionById(
  householdId: string,
  actionId: string,
): Promise<HermesActionRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_actions?household_id=eq.${encodeURIComponent(householdId)}&id=eq.${encodeURIComponent(actionId)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesActionById failed: ${res.status}`);
  const rows = (await res.json()) as HermesActionRow[];
  return rows[0] ?? null;
}

export async function dbGetHermesDigest(
  memberId: string,
  localDay: string,
): Promise<HermesDigestRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_digests?member_id=eq.${encodeURIComponent(memberId)}&local_day=eq.${encodeURIComponent(localDay)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesDigest failed: ${res.status}`);
  const rows = (await res.json()) as HermesDigestRow[];
  return rows[0] ?? null;
}

export async function dbMarkHermesDigestPushed(
  digestId: string,
  attempts: number,
  pushedAt: string,
): Promise<void> {
  const res = await fetch(
    supabaseRestUrl(`hermes_digests?id=eq.${encodeURIComponent(digestId)}`),
    {
      method: 'PATCH',
      headers: supabaseServiceHeaders(),
      body: JSON.stringify({ push_attempts: attempts, pushed_at: pushedAt }),
    },
  );
  if (!res.ok) throw new Error(`dbMarkHermesDigestPushed failed: ${res.status}`);
}

export async function dbInsertHermesChatRun(
  row: Omit<HermesChatRunRow, 'id' | 'created_at' | 'updated_at'>,
): Promise<HermesChatRunRow> {
  const res = await fetch(supabaseRestUrl('hermes_chat_runs'), {
    method: 'POST',
    headers: supabaseServiceHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbInsertHermesChatRun failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as HermesChatRunRow[];
  if (!rows[0]) throw new Error('dbInsertHermesChatRun returned no row');
  return rows[0];
}

export async function dbGetHermesChatRun(
  householdId: string,
  runId: string,
): Promise<HermesChatRunRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_chat_runs?household_id=eq.${encodeURIComponent(householdId)}&id=eq.${encodeURIComponent(runId)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesChatRun failed: ${res.status}`);
  const rows = (await res.json()) as HermesChatRunRow[];
  return rows[0] ?? null;
}

/** Returns null when no row matched, including when the status is no longer expectedStatus. */
export async function dbUpdateHermesChatRun(
  householdId: string,
  runId: string,
  patch: Partial<Pick<
    HermesChatRunRow,
    | 'status'
    | 'wait_reason'
    | 'current_step'
    | 'pending_work'
    | 'blocker'
    | 'resume_after'
    | 'iteration_count'
    | 'tool_call_count'
    | 'last_error'
    | 'completed_at'
  >>,
  expectedStatus: HermesChatRunStatus,
): Promise<HermesChatRunRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_chat_runs?household_id=eq.${encodeURIComponent(householdId)}&id=eq.${encodeURIComponent(runId)}&status=eq.${encodeURIComponent(expectedStatus)}`,
    ),
    {
      method: 'PATCH',
      headers: supabaseServiceHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbUpdateHermesChatRun failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as HermesChatRunRow[];
  return rows[0] ?? null;
}

export async function dbGetHermesRunStepByIdempotency(
  householdId: string,
  idempotencyKey: string,
): Promise<HermesRunStepRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_run_steps?household_id=eq.${encodeURIComponent(householdId)}&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&select=*&limit=1`,
    ),
    { headers: supabaseServiceHeaders() },
  );
  if (!res.ok) throw new Error(`dbGetHermesRunStepByIdempotency failed: ${res.status}`);
  const rows = (await res.json()) as HermesRunStepRow[];
  return rows[0] ?? null;
}

/** Claim a step. created=false means the idempotency key was already taken. */
export async function dbInsertHermesRunStep(
  row: Omit<HermesRunStepRow, 'id' | 'created_at'>,
): Promise<{ row: HermesRunStepRow; created: boolean }> {
  const res = await fetch(
    supabaseRestUrl('hermes_run_steps?on_conflict=household_id,idempotency_key'),
    {
      method: 'POST',
      headers: supabaseServiceHeaders({ Prefer: 'resolution=ignore-duplicates,return=representation' }),
      body: JSON.stringify(row),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbInsertHermesRunStep failed: ${res.status} ${detail}`);
  }
  const inserted = (await res.json()) as HermesRunStepRow[];
  if (inserted[0]) return { row: inserted[0], created: true };

  const existing = await dbGetHermesRunStepByIdempotency(row.household_id, row.idempotency_key);
  if (!existing) throw new Error('dbInsertHermesRunStep: conflict ignored but existing row not found');
  return { row: existing, created: false };
}

export async function dbUpdateHermesRunStep(
  householdId: string,
  stepId: string,
  patch: Partial<Pick<
    HermesRunStepRow,
    | 'status'
    | 'action_id'
    | 'result'
    | 'error_code'
    | 'error_message'
    | 'started_at'
    | 'finished_at'
    | 'attempt'
  >>,
): Promise<HermesRunStepRow | null> {
  const res = await fetch(
    supabaseRestUrl(
      `hermes_run_steps?household_id=eq.${encodeURIComponent(householdId)}&id=eq.${encodeURIComponent(stepId)}`,
    ),
    {
      method: 'PATCH',
      headers: supabaseServiceHeaders({ Prefer: 'return=representation' }),
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`dbUpdateHermesRunStep failed: ${res.status} ${detail}`);
  }
  const rows = (await res.json()) as HermesRunStepRow[];
  return rows[0] ?? null;
}
