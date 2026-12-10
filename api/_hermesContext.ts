import { dbGet, dbGetHouseholdMembersByHouseholdId, dbGetHouseholdMemory } from './_db.js';
import { filterVisibleFamilyItems } from './_hermesPrivacy.js';
import { HERMES_SYSTEM_PROMPT } from './_aiModels.js';
import { HERMES_TOOLS, NON_ADMIN_ALLOWED_TOOLS, type ToolDefinition } from './_hermesTools.js';
import { APP_MAP_DIGEST, MOUNTED_SURFACES } from './_appMap.js';
import { HERMES_SNAPSHOT_KEYS } from './_familyKeys.js';
import { formatLiveHouseholdData } from '../src/lib/hermesLiveData.js';
import { formatChicagoToday } from '../src/lib/householdDates.js';

export interface HermesContextInput {
  householdId: string;
  viewerMemberId?: string | null;
  callerRole: string;
  canControlDevices: boolean;
  surface: string;
  currentModule?: string;
  clientSnapshot?: string;
  sealedPersona?: string;
  enableTools: boolean;
  neutralMode: boolean;
  requestedRole?: string;
  modelId: string;
  toolsDegraded?: boolean;
}

export interface HermesContext {
  system: string;
  tools: ToolDefinition[];
  memoryCount: number;
}

export function buildCapabilityManifest(tools: ToolDefinition[]): string {
  if (!tools.length) {
    return '═══ YOUR CAPABILITIES ═══\nYou have no action tools on this surface. You may answer using only the context above and must never claim to have performed an action.';
  }
  return [
    '═══ YOUR CAPABILITIES (role-scoped; this is the complete executable set) ═══',
    ...tools.map((tool) => `- ${tool.name}: ${tool.description}`),
    'You cannot browse the internet, see another household\'s data, or read the private kid journal.',
  ].join('\n');
}

/** Normalize only the generated surface statement for parity assertions. */
export function normalizeSurfaceLine(system: string): string {
  return system.replace(/^You are speaking through: [^\n]+$/m, 'You are speaking through: <surface>.');
}

export function formatHermesSnapshot(data: {
  tasks?: unknown;
  shopping?: unknown;
  appointments?: unknown;
  promises?: unknown;
  meals?: unknown;
  routines?: unknown;
  bills?: unknown;
  pantry?: unknown;
  kidsActivities?: unknown;
  activities?: unknown;
}, now = new Date()): string {
  return formatLiveHouseholdData({
    ...data,
    routines: data.routines ?? [],
    pantry: data.pantry ?? [],
    kidsActivities: data.kidsActivities ?? [],
    activities: data.activities ?? [],
    includeMoney: true,
  }, now.getTime());
}

async function loadServerSnapshot(householdId: string, includeMoney: boolean, viewerMemberId: string | null): Promise<string> {
  const keys = HERMES_SNAPSHOT_KEYS;
  const [tasks, shopping, appointments, promises, meals, routines, bills, pantry, kidsActivities, activities] = await Promise.all([
    dbGet(keys.tasks, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.shopping, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.appointments, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.promises, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.meals, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.routines, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    includeMoney ? dbGet(keys.bills, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)) : Promise.resolve(undefined),
    dbGet(keys.pantry, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.kidsActivities, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
    dbGet(keys.activities, householdId).then((v) => filterVisibleFamilyItems(v, viewerMemberId)),
  ]);
  return formatLiveHouseholdData({
    tasks, shopping, appointments, promises, meals, routines,
    bills: includeMoney ? bills : undefined,
    pantry, kidsActivities, activities,
    includeMoney,
  });
}

export async function buildHermesContext(input: HermesContextInput): Promise<HermesContext> {
  // The route validates this sealed surface and its memberId before calling us.
  // It intentionally performs no household reads and returns no tools.
  if (input.surface === 'kids-monster') {
    return { system: input.sealedPersona || '', tools: [], memoryCount: 0 };
  }

  const isChild = input.callerRole === 'child' || input.requestedRole === 'child';
  const isAdmin = (input.callerRole === 'admin' || input.callerRole === 'superadmin') && !isChild;
  const tools = input.enableTools
    ? HERMES_TOOLS.filter((tool) => {
      if (tool.name === 'controlDevice' || tool.name === 'discoverSmartHome') return input.canControlDevices && !isChild;
      return isAdmin || NON_ADMIN_ALLOWED_TOOLS.has(tool.name);
    })
    : [];

  const [members, memories, serverSnapshot] = await Promise.all([
    dbGetHouseholdMembersByHouseholdId(input.householdId).catch(() => []),
    isAdmin ? dbGetHouseholdMemory(input.householdId).catch(() => []) : Promise.resolve([]),
    input.clientSnapshot ? Promise.resolve('') : loadServerSnapshot(input.householdId, isAdmin, input.viewerMemberId ?? null).catch(() => ''),
  ]);
  const memberBlock = members.length
    ? `HOUSEHOLD MEMBERS (name and role): ${members.map((member) => `${member.name} (${member.role})`).join(', ')}`
    : 'HOUSEHOLD MEMBERS: none listed';
  const safeSnapshot = isChild
    ? (input.clientSnapshot || '').replace(/^.*(?:BILLS UNPAID|FINANCE):.*$/gim, 'FINANCE: not available to this account')
    : input.clientSnapshot || serverSnapshot;
  const memoryBlock = memories.length
    ? `═══ MY MEMORY (this household only) ═══\n${memories.map((memory) => memory.text).join('\n')}`
    : '═══ MY MEMORY ═══\nNo learned household memories are stored yet.';
  const selfBlock = [
    '═══ ABOUT YOU & THIS APP ═══',
    'You are Hermes inside HotMessExpress (Bear House), a family OS.',
    `Hermes is available through: ${MOUNTED_SURFACES}.`,
    `App directory: ${APP_MAP_DIGEST}.`,
    `You are speaking through: ${input.surface}.`,
    input.currentModule ? `The user is currently looking at: ${input.currentModule}.` : '',
    `Model this turn: ${input.modelId}. Tools: ${input.toolsDegraded ? 'degraded; text only' : tools.length ? 'available' : 'not enabled on this request'}.`,
    `Today in America/Chicago: ${formatChicagoToday()}.`,
    'If asked what model you are running on, answer from "Model this turn" and do not substitute a different model.',
    'If asked what you can do, answer only from the role-scoped capability list below.',
  ].filter(Boolean).join('\n');
  const truthRules = [
    '═══ TRUTH RULES ═══',
    'Only mention tasks, shopping items, meals, routines, bills, appointments, and activities that appear in the live data. If it is not listed, say you do not see it. Never invent chores or items.',
    'When you call a tool, also write the answer to the user\'s question in your text. Do not answer with a tool call alone.',
    'Do not say a record was saved, added, updated, or completed. The app checks each write and appends a verified summary of what saved and what failed.',
    'When the user asks to keep something private, call addTask, addShopping, addAppointment, addPromise, or logEmotion once per item with private true, plus shareWith if they name one person who may also see it. Never put private content in saveHouseholdBatch, genericAction, or updateMemory. If those five tools cannot hold it, say so and save nothing.',
    'A list of several items goes in one saveHouseholdBatch call so none are dropped, unless the user asked to keep them private. To fill recipes and shop them, call planMeals with ingredients and shop:true.',
    'Copy every date the user states into a dueDate or date field as YYYY-MM-DD, using Today in America/Chicago for "tomorrow" and weekdays.',
    'To change a bill or appointment after it is saved, call updateBill or updateAppointment. Do not add a second copy.',
    'If a task, shopping item, or activity is already listed, the app updates or skips it instead of duplicating it.',
    'When someone asks for help replying calmly to a tense message (from a teacher, landlord, coworker, family member, or ex), offer a calm rewrite and mention they can open the Calm Reply tool.',
  ].join('\n');
  const neutralHint = input.neutralMode && !isChild
    ? '[Hermes Neutral Co-Parent Mode Active]\nUse brief, informative, friendly, firm language focused on child logistics. Remove blame and do not take sides.'
    : '';
  const childHint = isChild
    ? '[Child Safety Persona Active]\nKeep answers age-appropriate and supportive. Do not discuss household finances, billing, or parental legal disagreements. If the child describes immediate danger, encourage contacting a trusted adult or crisis support.'
    : '';

  return {
    system: [
      HERMES_SYSTEM_PROMPT,
      selfBlock,
      memberBlock,
      safeSnapshot,
      memoryBlock,
      truthRules,
      buildCapabilityManifest(tools),
      neutralHint,
      childHint,
    ].filter(Boolean).join('\n\n'),
    tools,
    memoryCount: memories.length,
  };
}
