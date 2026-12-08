import { emailSourcePlugin } from './email.js';
import { houseChecksSourcePlugin } from './houseChecks.js';
import type { SourceDescriptor, SourcePlugin } from './types.js';

/**
 * Source plugin registry. Adding a new source takes one file in api/_sources/
 * plus one entry in SOURCE_PLUGINS below.
 */
export const SOURCE_PLUGINS: SourcePlugin[] = [
  emailSourcePlugin,
  houseChecksSourcePlugin,
];

export function listSourceDescriptors(plugins: readonly SourcePlugin[] = SOURCE_PLUGINS): SourceDescriptor[] {
  return plugins.map((plugin) => ({
    key: plugin.key,
    label: plugin.label,
    blurb: plugin.blurb,
    riskCeiling: plugin.riskCeiling,
    perMember: plugin.perMember,
  }));
}

export function getSourcePlugin(
  key: string,
  plugins: readonly SourcePlugin[] = SOURCE_PLUGINS,
): SourcePlugin | undefined {
  return plugins.find((plugin) => plugin.key === key);
}

export type {
  DailyBrainSummary,
  ObservationVisibility,
  RawObservationInput,
  SourceDescriptor,
  SourcePlugin,
  SourcePollContext,
  SourcePollMember,
  SourcePollResult,
  SourceRiskCeiling,
} from './types.js';
export { ingestObservation } from './ingest.js';
