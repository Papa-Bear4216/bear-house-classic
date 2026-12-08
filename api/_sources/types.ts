import type { HermesMemberSettingsRow } from '../_hermesTypes.js';

export type SourceRiskCeiling = 'micro' | 'standard' | 'careful' | 'deep_risky';
export type ObservationVisibility = 'owner' | 'household' | 'parents';

export interface RawObservationInput {
  householdId: string;
  sourceKey: string;
  ownerMemberId: string;
  externalId: string;
  title: string | null;
  body: string | null;
  link: string | null;
  observedAt?: string;
  visibility?: ObservationVisibility;
  sourceType?: 'email' | 'house_checks' | 'other';
}

export interface SourcePollResult {
  status: 'ok' | 'needs_reconnect' | 'off';
  ownerMemberId: string | null;
  observations: RawObservationInput[];
  nextCursor?: string;
}

export interface SourcePollMember {
  id: string;
  name: string;
  role: string;
}

export interface DailyBrainSummary {
  shoppingAdded: string[];
  tasksAdded: string[];
  carMaintenanceAdded: string[];
  gmailTasksAdded: string[];
  emotionsFlagged: string[];
}

export interface SourcePollContext {
  householdId: string;
  localDay: string;
  members: SourcePollMember[];
  memberSettingsById: Map<string, Pick<HermesMemberSettingsRow, 'email_visibility' | 'private_mode'>>;
  cursors: Map<string, string>;
  dailyBrainResult?: DailyBrainSummary | { error: string };
  dryRun?: boolean;
}

export interface SourceDescriptor {
  key: string;
  label: string;
  blurb: string;
  riskCeiling: SourceRiskCeiling;
  perMember: boolean;
}

export interface SourcePlugin extends SourceDescriptor {
  poll(ctx: SourcePollContext): Promise<SourcePollResult[]>;
}
