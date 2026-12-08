/**
 * Public Hermes Pickups defaults. Behavior reads these rows at runtime.
 * Changing a household's row changes the pass without a deploy.
 * timezone null means "use the household zone if one is stored, otherwise UTC".
 * There is no household timezone column today; callers pass that zone in.
 */

export const HERMES_AUTONOMY = ['safe_auto', 'ask_first', 'quiet'] as const;
export const HERMES_MINORS_CLOUD = ['masked', 'local_only', 'off'] as const;
export const HERMES_EMAIL_VISIBILITY = ['owner', 'household'] as const;
export const HERMES_ON_DEVICE_UNSURE = ['cloud', 'ask', 'never'] as const;
export const HERMES_RAW_RETENTION = ['purge_after_extract', 'keep_24h', 'keep_7d'] as const;
export const HERMES_PAGE_ACCESS = ['by_role', 'on', 'off'] as const;

export type HermesAutonomy = (typeof HERMES_AUTONOMY)[number];
export type HermesMinorsCloud = (typeof HERMES_MINORS_CLOUD)[number];
export type HermesEmailVisibility = (typeof HERMES_EMAIL_VISIBILITY)[number];
export type HermesOnDeviceUnsure = (typeof HERMES_ON_DEVICE_UNSURE)[number];
export type HermesRawRetention = (typeof HERMES_RAW_RETENTION)[number];
export type HermesPageAccess = (typeof HERMES_PAGE_ACCESS)[number];
export type HouseholdRole = 'superadmin' | 'admin' | 'child' | 'pet';

export interface HermesHouseholdSettings {
  timezone: string | null;
  passCadence: 'nightly';
  autonomy: HermesAutonomy;
  minorsCloud: HermesMinorsCloud;
  sharedListsFromPrivateSources: boolean;
  localModelEnabled: boolean;
  dailyTokenCap: number;
}

export interface HermesMemberSettings {
  emailVisibility: HermesEmailVisibility;
  morningPush: boolean;
  morningPushLocalTime: string;
  privateMode: boolean;
  onDeviceUnsure: HermesOnDeviceUnsure;
  rawEmailRetention: HermesRawRetention;
  ownPageAccess: HermesPageAccess;
}

export const HERMES_HOUSEHOLD_DEFAULTS: HermesHouseholdSettings = {
  timezone: null,
  passCadence: 'nightly',
  autonomy: 'safe_auto',
  minorsCloud: 'masked',
  sharedListsFromPrivateSources: false,
  localModelEnabled: false,
  dailyTokenCap: 60000,
};

export const HERMES_MEMBER_DEFAULTS: HermesMemberSettings = {
  emailVisibility: 'owner',
  morningPush: false,
  morningPushLocalTime: '06:30',
  privateMode: false,
  onDeviceUnsure: 'cloud',
  rawEmailRetention: 'purge_after_extract',
  ownPageAccess: 'by_role',
};

export function defaultMorningPush(role: HouseholdRole): boolean {
  return role === 'admin' || role === 'superadmin';
}

/** Null setting, then the household's stored zone, then UTC. */
export function resolveHermesTimezone(setting: string | null | undefined, householdTimezone: string | null | undefined): string {
  const chosen = setting?.trim() || householdTimezone?.trim() || '';
  return chosen || 'UTC';
}

/** safe_auto may write low-risk items. ask_first and quiet never do. */
export function mayAutoWrite(settings: Pick<HermesHouseholdSettings, 'autonomy'>): boolean {
  return settings.autonomy === 'safe_auto';
}

export function pageOpenForRole(role: HouseholdRole, access: HermesPageAccess): boolean {
  if (role === 'child' || role === 'pet') return access === 'on';
  return access !== 'off';
}
