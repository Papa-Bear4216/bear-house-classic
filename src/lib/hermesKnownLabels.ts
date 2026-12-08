import { DAYS, MEALS, MEALS_STORAGE_KEY, defaultPlan, type Day, type MealType } from '@/components/familyos/sections/mealPlannerShared';
import { KEYS, loadJSON } from './familyos';
import { loadRoutines } from './routines';

/** Names Hermes is allowed to repeat. Anything else quoted as a household item is dropped. */
export function collectKnownLabels(): string[] {
  const labels: string[] = [];
  const take = (key: string, read: (row: Record<string, unknown>) => unknown) => {
    try {
      for (const row of loadJSON<Record<string, unknown>[]>(key, [])) {
        const label = read(row);
        if (typeof label === 'string' && label.trim()) labels.push(label);
      }
    } catch {
      // A missing storage stub should not hide the model's real answer.
    }
  };
  take(KEYS.tasks, (row) => row.text);
  take('familyos_shopping', (row) => row.name);
  take('familyos_bills', (row) => row.name);
  take('familyos_appointments', (row) => row.title || row.type);
  take(KEYS.promises, (row) => row.text);
  take('familyos_activities_kids', (row) => row.name);
  take(KEYS.activities, (row) => row.name);
  try {
    for (const routine of loadRoutines()) labels.push(routine.title);
  } catch { /* ignore */ }
  try {
    const plan = loadJSON<Record<string, Partial<Record<MealType, string>>>>(MEALS_STORAGE_KEY, defaultPlan());
    for (const day of DAYS) {
      for (const meal of MEALS) {
        const name = plan[day as Day]?.[meal];
        if (typeof name === 'string' && name.trim()) labels.push(name);
      }
    }
  } catch { /* ignore */ }
  return labels;
}
