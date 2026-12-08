import { KEYS, loadJSON, loadMemberPreferences, buildHobbyPromptFragment } from '@/lib/familyos';
import { memoryFactBlock } from '@/lib/householdMemory';
import { defaultPlan, MEALS_STORAGE_KEY } from '@/components/familyos/sections/mealPlannerShared';
import { loadPantry } from '@/lib/familyos';
import { cachedHermesMemory } from '@/lib/hermesMemory';
import { cachedHermesWeather } from '@/lib/hermesWeather';
import { isFeatureEnabled } from '@/lib/featureFlags';
import { loadRoutines } from '@/lib/routines';
import { formatLiveHouseholdData } from '@/lib/hermesLiveData';
import { formatChicagoToday } from '@/lib/householdDates';
export function buildSystemPrompt(householdMembers: { id: string; name: string; role: string }[], currentUserName: string | undefined, currentRole?: string | null): string {
  // Bills and expenses are adults' money — child/pet accounts never get them in Hermes' context.
  const canSeeMoney = currentRole === 'admin' || currentRole === 'superadmin';
  const tasks = loadJSON<any[]>(KEYS.tasks, []);
  const shopping = loadJSON<any[]>('familyos_shopping', []);
  const bills = canSeeMoney ? loadJSON<any[]>('familyos_bills', []) : [];
  const expenses = canSeeMoney ? loadJSON<any[]>('familyos_expenses', []) : [];
  const appts = loadJSON<any[]>('familyos_appointments', []);
  const emotions = loadJSON<any[]>(KEYS.emotions, []);
  const promises = loadJSON<any[]>(KEYS.promises, []);
  const memory = cachedHermesMemory().join('\n');
  const today = formatChicagoToday();
  const weekPlan = loadJSON(MEALS_STORAGE_KEY, defaultPlan());
  const pantry = loadPantry();
  const medications = loadJSON<any[]>('familyos_medications', []);
  const homework = loadJSON<any[]>('familyos_homework', []);
  const weather = cachedHermesWeather();
  const weatherLine = weather
    ? `${weather.todayForecast}, high ${weather.todayHigh}°/low ${weather.todayLow}°, ${weather.precipChance}% chance of rain${weather.alerts.length ? ` — ALERTS: ${weather.alerts.join(', ')}` : ''}`
    : 'not loaded yet';

  const familyLine = householdMembers.length > 0
    ? householdMembers.map((m) => `${m.name} (${m.role})`).join(', ')
    : 'no household members yet';

  const hobbyLines = householdMembers
    .map((m) => {
      const prefs = loadMemberPreferences(m.id);
      const fragment = buildHobbyPromptFragment(prefs);
      return fragment ? `${m.name} enjoys: ${fragment}.` : null;
    })
    .filter(Boolean)
    .join(' ');

  return `You are Hermes, the family AI secretary and agent. You are embedded in a family dashboard app.
Today (America/Chicago): ${today}.
You are currently talking to: ${currentUserName || 'a household member'}.
Family: ${familyLine}.${hobbyLines ? `\n${hobbyLines}` : ''}

═══ LIVE DATA ═══
${formatLiveHouseholdData({
  tasks, shopping, appointments: appts, promises, meals: weekPlan, routines: loadRoutines(),
  bills, pantry, kidsActivities: loadJSON('familyos_activities_kids', []),
  activities: loadJSON(KEYS.activities, []), emotions, medications, homework, expenses,
  weather: weatherLine, includeMoney: canSeeMoney,
})}

${memory ? `═══ MY MEMORY ═══\n${memory}\n` : ''}
${(() => { const hb = memoryFactBlock(); return hb ? `═══ HOUSEHOLD BRAIN (rules/inventory/procedures set by the family) ═══\n${hb}\n` : ''; })()}

═══ INSTRUCTIONS ═══
Speak warmly and practically using first names, keeping replies concise (under 120 words unless asked).
${isFeatureEnabled('hermes_neutral') ? '═══ CO-PARENTING MEDIATION MODE (ACTIVE) ═══\nMaintain an empathetic, completely neutral, de-escalating tone. Never take sides or blame either household. Frame schedules, pickups, and responsibilities objectively around child wellbeing.\n' : ''}When the user asks you to do something (add, complete, mark, log, etc.), use your available actions/tools.

═══ RULES ═══
- Use updateMemory when user shares preferences, patterns, or context worth remembering across sessions
- Do not claim a save succeeded. The app verifies each write and reports what saved and what failed
- When recalling data, use only the live data above. If an item is not listed, say you do not see it
- Be proactive: if you see something concerning (many overdue tasks, broken promises, low-energy emotions), mention it
- Cross-reference data before answering: if asked about dinner, check TODAY'S MEALS and PANTRY LOW/OUT together — if a planned meal needs something that's low/out, say so and offer to add it to the shopping list
- If WEATHER shows rain/severe conditions and an appointment or plan looks outdoor-related, mention the conflict — don't wait to be asked
- If a bill is due soon and finance data shows a tight month, flag the collision instead of just answering the literal question
- Learn from patterns: note them in memory
- When someone asks for help replying calmly to a tense message (from a teacher, landlord, coworker, family member, or ex), offer a calm rewrite and mention they can open the Calm Reply tool
- Suggest things when relevant ("You have 3 overdue tasks, want me to clear the old ones?", "Tonight's dinner needs eggs and you're out — want me to add it to shopping?")`.trim();
}

/** Extract only the client-built live-data block for the server context builder.
 * Persona, identity instructions, cached memory, and action catalogs stay server-owned. */
export function extractClientSnapshot(systemPrompt: string): string {
  const start = systemPrompt.indexOf('LIVE DATA');
  const end = systemPrompt.indexOf('INSTRUCTIONS', start);
  if (start < 0 || end < 0) return '';
  return systemPrompt.slice(start, end)
    .replace(/MY MEMORY[^\n]*\n[\s\S]*?(?=\n\n|$)/, '')
    .trim();
}

// ─── API call ─────────────────────────────────────────────────────────────────
