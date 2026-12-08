import { dbInsertHermesObservation } from '../_hermesDb.js';
import type { HermesObservationRow } from '../_hermesTypes.js';
import type { ObservationVisibility, RawObservationInput } from './types.js';

export interface IngestDeps {
  insertObservation?: typeof dbInsertHermesObservation;
  getMemberEmailVisibility?: (memberId: string) => Promise<'owner' | 'household'>;
}

export interface IngestResult {
  id: string;
  created: boolean;
  visibility: ObservationVisibility;
  observation: HermesObservationRow;
}

/**
 * Ingest a single observation idempotently.
 * Visibility defaults to the owner's email_visibility setting ('owner' by default)
 * for email observations, and 'owner' fail-closed if no visibility is provided.
 */
export async function ingestObservation(
  input: RawObservationInput,
  deps: IngestDeps = {},
): Promise<IngestResult> {
  const insert = deps.insertObservation ?? dbInsertHermesObservation;

  let visibility: ObservationVisibility = input.visibility ?? 'owner';
  if (!input.visibility && (input.sourceType === 'email' || input.sourceKey === 'gmail')) {
    visibility = deps.getMemberEmailVisibility
      ? await deps.getMemberEmailVisibility(input.ownerMemberId)
      : 'owner';
  }

  const { row, created } = await insert({
    household_id: input.householdId,
    source_key: input.sourceKey,
    owner_member_id: input.ownerMemberId,
    visibility,
    external_id: input.externalId,
    title: input.title,
    body: input.body,
    link: input.link,
    observed_at: input.observedAt,
  });

  return {
    id: row.id,
    created,
    visibility: row.visibility,
    observation: row,
  };
}
