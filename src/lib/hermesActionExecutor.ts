import { KEYS, loadJSON, saveJSON, uid, loadPantry, decrementPantry, savePantry } from '@/lib/familyos';
import { normalizeShoppingCategory } from '@/lib/shoppingCategories';
import { defaultPlan, MEALS_STORAGE_KEY, applyMealCooked, type Day, type MealType, type WeekPlan } from '@/components/familyos/sections/mealPlannerShared';
import { CARS_STORAGE_KEY } from '@/components/familyos/sections/carMaintenanceKeys';
import { runGenericAction, setMealPlanAction } from '@/lib/hermesActions';
import { getAccessToken } from '@/lib/householdAuth';
import { apiUrl } from '@/lib/api';
import { addHermesMemory, supersedeClosestMemory } from '@/lib/hermesMemory';
import { changedFields, findNearMatch } from '@/lib/hermesDedupe';
import { runHouseholdBatch } from '@/lib/hermesBatch';
import { formatLiveHouseholdData } from '@/lib/hermesLiveData';
import { loadRoutines } from '@/lib/routines';
import { inferDateFromText, parseHouseholdDate, upcomingWeekdays } from '@/lib/householdDates';
import { isDayName, isMealType, planMealShopping } from '@/lib/mealShopping';
import { PRIVATE_TOOLS, addPrivate } from '@/lib/hermesPrivate';

/** Noon in America/Chicago on the calendar day the model named. */
export function toDueTimestamp(value: unknown, now = Date.now()): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  return parseHouseholdDate(value, now)?.noonTs ?? null;
}

function taskDue(text: string, explicit: unknown): { ts: number | null; label: string } {
  const parsed = parseHouseholdDate(explicit) ?? (explicit == null || explicit === '' ? inferDateFromText(text) : null);
  return { ts: parsed?.noonTs ?? null, label: parsed?.date ?? '' };
}

function confirmIds(key: string, ids: string[]): boolean {
  const rows = loadJSON<{ id?: string }[]>(key, []);
  return ids.every((id) => rows.some((row) => row.id === id));
}

export type ActionType = 'addTask'|'completeTask'|'uncompleteTask'|'deleteTask'|'updateTask'|'addShopping'|'completeShoppingItem'|'updateShopping'|'addBill'|'markBillPaid'|'updateBill'|'addAppointment'|'updateAppointment'|'addPromise'|'completePromise'|'logEmotion'|'updateMemory'|'clearWeekMeals'|'setMealPlan'|'planMeals'|'addMealsToShopping'|'saveHouseholdBatch'|'queryHousehold'|'genericAction'|'markMealCooked'|'addCarMaintenanceEntry'|'controlDevice'|'discoverSmartHome'|'notifyPerson'|'manageMember';
export interface ActionParams extends Record<string, any> {}
export interface Action { type: ActionType; params: ActionParams }
export interface ActionResult { result: string; ok: boolean; kind?: 'write' | 'read' | 'report' }
async function savePrivately(type: string, params: Action['params']): Promise<ActionResult> {
  if (!PRIVATE_TOOLS.has(type)) {
    return { result: 'Only new tasks, shopping items, appointments, promises and moods can be private. Nothing was saved.', ok: false };
  }
  const saved = await addPrivate(type, params);
  if (!saved.ok) {
    // 'report' keeps the reply from adding "Nothing was saved" when we don't know.
    return { result: saved.error ?? 'Could not save that privately.', ok: false, ...(saved.uncertain ? { kind: 'report' as const } : {}) };
  }
  const label = String(params.text || params.title || params.name || params.emotion || 'that');
  const who = saved.sharedWith ? `you and ${saved.sharedWith}` : 'you';
  // 'report': the sentence already says what happened, so no "Saved:" prefix.
  return { result: `Saved "${label}" privately. Only ${who} can see it.`, ok: true, kind: 'report' };
}

// What may still run in a reply that also has something private. Everything
// else could copy the private words somewhere the family can read.
const SAFE_WITH_PRIVATE = new Set(['queryHousehold', 'controlDevice', 'discoverSmartHome']);

export async function executeAction(
  action: Action,
  defaultPerson: string,
  householdMembers: { id: string; name: string; role: string }[],
  currentMemberId?: string,
  options?: { allowMoney?: boolean; privateTurn?: boolean },
): Promise<ActionResult> {
  const allowMoney = options?.allowMoney !== false;
  try {
    const p = action.params;

    // Must come before anything below reads or writes the shared lists.
    if (p.private || p.shareWith) return await savePrivately(action.type, p);
    if (options?.privateTurn && !SAFE_WITH_PRIVATE.has(action.type)) {
      return { result: 'Held back so your private details stay private. If the family can see this one, ask for it in a separate message.', ok: false };
    }

    // ── Tasks ──────────────────────────────────────────────────────────────
    if (action.type === 'addTask') {
      const tasks = loadJSON<any[]>(KEYS.tasks, []);
      const text = String(p.text || 'Untitled task');
      const due = taskDue(text, p.dueDate);
      const open = tasks.filter((task) => !task.completed && !task.deletedAt);
      const existing = findNearMatch(open, text, (task) => String(task.text || ''));
      if (existing) {
        const provided: Record<string, unknown> = {};
        if (p.person) provided.person = p.person;
        if (p.priority) provided.priority = p.priority;
        if (p.category) provided.category = p.category;
        if (p.dueDate || (!existing.dueDate && due.ts)) provided.dueDate = due.ts;
        const patch = changedFields(existing, provided);
        if (!Object.keys(patch).length) {
          return { result: `Already on the list: "${existing.text}"`, ok: true, kind: 'report' };
        }
        const next = tasks.map((task) => task.id === existing.id ? { ...task, ...patch } : task);
        saveJSON(KEYS.tasks, next);
        if (!confirmIds(KEYS.tasks, [existing.id])) return { result: `Could not update task "${existing.text}"`, ok: false };
        return { result: `Updated existing task "${existing.text}"${patch.dueDate && due.label ? ` due ${due.label}` : ''}`, ok: true, kind: 'report' };
      }
      const task = {
        id: uid(), createdAt: Date.now(), completed: false, source: 'hermes',
        text,
        person: p.person || defaultPerson,
        priority: p.priority || 'Medium',
        category: p.category || 'General',
        dueEstimate: p.dueEstimate || (due.ts ? 'This Week' : 'No Deadline'),
        dueDate: due.ts,
      };
      saveJSON(KEYS.tasks, [task, ...tasks]);
      if (!confirmIds(KEYS.tasks, [task.id])) return { result: `Task "${task.text}" did not save`, ok: false };
      return { result: `Added task: "${task.text}" for ${task.person}${due.label ? ` due ${due.label}` : ''}`, ok: true };
    }

    if (action.type === 'updateTask') {
      const tasks = loadJSON<any[]>(KEYS.tasks, []);
      const match = String(p.match || '');
      const idx = tasks.findIndex((task) => task.id === p.id || (match && findNearMatch([task], match, (row) => String(row.text || ''))));
      if (idx < 0) return { result: `No task matching "${p.match || p.id}"`, ok: false };
      const due = p.dueDate ? taskDue(String(tasks[idx].text || ''), p.dueDate) : null;
      const patch = changedFields(tasks[idx], {
        ...(p.text ? { text: p.text } : {}),
        ...(p.person ? { person: p.person } : {}),
        ...(p.priority ? { priority: p.priority } : {}),
        ...(p.category ? { category: p.category } : {}),
        ...(due?.ts ? { dueDate: due.ts } : {}),
      });
      if (!Object.keys(patch).length) return { result: `Task "${tasks[idx].text}" already matches that`, ok: true, kind: 'report' };
      tasks[idx] = { ...tasks[idx], ...patch };
      saveJSON(KEYS.tasks, tasks);
      if (!confirmIds(KEYS.tasks, [tasks[idx].id])) return { result: `Could not update task "${tasks[idx].text}"`, ok: false };
      return { result: `Updated task "${tasks[idx].text}"${due?.label ? ` due ${due.label}` : ''}`, ok: true };
    }

    if (action.type === 'completeTask') {
      const tasks = loadJSON<any[]>(KEYS.tasks, []);
      const match = (p.match || '').toLowerCase();
      const idx = tasks.findIndex(t => !t.completed && (t.id === p.id || t.text?.toLowerCase().includes(match)));
      if (idx === -1) return { result: `No open task matching "${p.match}"`, ok: false };
      tasks[idx] = { ...tasks[idx], completed: true, completedAt: Date.now(), completedBy: p.person || 'Hermes' };
      saveJSON(KEYS.tasks, tasks);
      return { result: `Completed: "${tasks[idx].text}"`, ok: true };
    }

    if (action.type === 'uncompleteTask') {
      const tasks = loadJSON<any[]>(KEYS.tasks, []);
      const match = (p.match || '').toLowerCase();
      const idx = tasks.findIndex(t => t.completed && (t.id === p.id || t.text?.toLowerCase().includes(match)));
      if (idx === -1) return { result: `No completed task matching "${p.match}"`, ok: false };
      tasks[idx] = { ...tasks[idx], completed: false, completedAt: null };
      saveJSON(KEYS.tasks, tasks);
      return { result: `Reopened: "${tasks[idx].text}"`, ok: true };
    }

    if (action.type === 'deleteTask') {
      const tasks = loadJSON<any[]>(KEYS.tasks, []);
      const match = (p.match || '').toLowerCase();
      const before = tasks.length;
      const after = tasks.filter(t => t.id !== p.id && !t.text?.toLowerCase().includes(match));
      saveJSON(KEYS.tasks, after);
      return { result: `Removed ${before - after.length} task(s)`, ok: true };
    }

    // ── Shopping ───────────────────────────────────────────────────────────
    if (action.type === 'addShopping') {
      const items = loadJSON<any[]>('familyos_shopping', []);
      const name = String(p.name || 'Unknown item');
      const open = items.filter((item) => !item.completed && !item.deletedAt);
      const existing = findNearMatch(open, name, (item) => String(item.name || ''));
      if (existing) {
        const patch = changedFields(existing, {
          ...(p.quantity ? { quantity: String(p.quantity) } : {}),
          ...(p.assignedTo ? { assignedTo: p.assignedTo } : {}),
        });
        if (!Object.keys(patch).length) {
          return { result: `Already on the shopping list: "${existing.name}"`, ok: true, kind: 'report' };
        }
        const next = items.map((item) => item.id === existing.id ? { ...item, ...patch } : item);
        saveJSON('familyos_shopping', next);
        if (!confirmIds('familyos_shopping', [existing.id])) return { result: `Could not update shopping item "${existing.name}"`, ok: false };
        return { result: `Updated existing shopping item "${existing.name}"`, ok: true, kind: 'report' };
      }
      const item = {
        id: uid(), createdAt: Date.now(), completed: false, source: 'hermes',
        name,
        category: normalizeShoppingCategory(p.category, name),
        quantity: p.quantity || '1',
        assignedTo: p.assignedTo || 'General',
      };
      saveJSON('familyos_shopping', [item, ...items]);
      if (!confirmIds('familyos_shopping', [item.id])) return { result: `Shopping item "${item.name}" did not save`, ok: false };
      return { result: `Added to shopping: "${item.name}" ×${item.quantity}`, ok: true };
    }

    if (action.type === 'updateShopping') {
      const items = loadJSON<any[]>('familyos_shopping', []);
      const match = String(p.match || '');
      const idx = items.findIndex((item) => !item.completed && (item.id === p.id || (match && findNearMatch([item], match, (row) => String(row.name || '')))));
      if (idx < 0) return { result: `Shopping item not found: "${p.match || p.id}"`, ok: false };
      const patch = changedFields(items[idx], {
        ...(p.name ? { name: p.name } : {}),
        ...(p.quantity ? { quantity: String(p.quantity) } : {}),
        ...(p.assignedTo ? { assignedTo: p.assignedTo } : {}),
      });
      if (!Object.keys(patch).length) return { result: `Shopping item "${items[idx].name}" already matches that`, ok: true, kind: 'report' };
      items[idx] = { ...items[idx], ...patch };
      saveJSON('familyos_shopping', items);
      if (!confirmIds('familyos_shopping', [items[idx].id])) return { result: `Could not update "${items[idx].name}"`, ok: false };
      return { result: `Updated shopping item "${items[idx].name}"`, ok: true };
    }

    if (action.type === 'completeShoppingItem') {
      const items = loadJSON<any[]>('familyos_shopping', []);
      const match = (p.match || '').toLowerCase();
      const idx = items.findIndex(i => !i.completed && (i.id === p.id || i.name?.toLowerCase().includes(match)));
      if (idx === -1) return { result: `Item not found: "${p.match}"`, ok: false };
      items[idx] = { ...items[idx], completed: true, completedAt: Date.now() };
      saveJSON('familyos_shopping', items);
      return { result: `Got "${items[idx].name}" ✓`, ok: true };
    }

    // ── Bills ──────────────────────────────────────────────────────────────
    if (action.type === 'addBill') {
      if (!allowMoney) return { result: 'Permission denied (admin required)', ok: false };
      const bills = loadJSON<any[]>('familyos_bills', []);
      const name = String(p.name || 'Unnamed bill');
      const amount = typeof p.amount === 'number' ? p.amount : Number.parseFloat(p.amount) || 0;
      const due = parseHouseholdDate(p.dueDate) ?? inferDateFromText(name);
      const open = bills.filter((bill) => !bill.paid && !bill.deletedAt);
      const existing = findNearMatch(open, name, (bill) => String(bill.name || ''));
      if (existing) {
        const patch = changedFields(existing, {
          amount,
          ...(due ? { dueDate: due.noonTs } : {}),
          ...(typeof p.recurring === 'boolean' ? { recurring: p.recurring } : {}),
        });
        if (!Object.keys(patch).length) return { result: `Already tracking bill "${existing.name}"`, ok: true, kind: 'report' };
        const next = bills.map((bill) => bill.id === existing.id ? { ...bill, ...patch } : bill);
        saveJSON('familyos_bills', next);
        if (!confirmIds('familyos_bills', [existing.id])) return { result: `Could not update bill "${existing.name}"`, ok: false };
        return { result: `Updated existing bill "${existing.name}"${due ? ` due ${due.date}` : ''}`, ok: true, kind: 'report' };
      }
      const bill = {
        id: uid(), createdAt: Date.now(), paid: false, source: 'hermes',
        name,
        amount,
        dueDate: due?.noonTs ?? null,
        recurring: p.recurring || false,
        category: p.category || 'General',
      };
      saveJSON('familyos_bills', [bill, ...bills]);
      if (!confirmIds('familyos_bills', [bill.id])) return { result: `Bill "${bill.name}" did not save`, ok: false };
      return { result: `Added bill: "${bill.name}" $${bill.amount}${due ? ` due ${due.date}` : ''}`, ok: true };
    }

    if (action.type === 'updateBill') {
      if (!allowMoney) return { result: 'Permission denied (admin required)', ok: false };
      const bills = loadJSON<any[]>('familyos_bills', []);
      const match = String(p.match || '');
      const idx = bills.findIndex((bill) => bill.id === p.id || (match && findNearMatch([bill], match, (row) => String(row.name || ''))));
      if (idx < 0) return { result: `Bill not found: "${p.match || p.id}"`, ok: false };
      const due = p.dueDate ? parseHouseholdDate(p.dueDate) : null;
      const amount = p.amount == null ? undefined : (typeof p.amount === 'number' ? p.amount : Number.parseFloat(p.amount));
      const patch = changedFields(bills[idx], {
        ...(p.name ? { name: p.name } : {}),
        ...(amount != null && Number.isFinite(amount) ? { amount } : {}),
        ...(due ? { dueDate: due.noonTs } : {}),
        ...(typeof p.recurring === 'boolean' ? { recurring: p.recurring } : {}),
        ...(p.category ? { category: p.category } : {}),
      });
      if (!Object.keys(patch).length) return { result: `Bill "${bills[idx].name}" already matches that`, ok: true, kind: 'report' };
      bills[idx] = { ...bills[idx], ...patch };
      saveJSON('familyos_bills', bills);
      if (!confirmIds('familyos_bills', [bills[idx].id])) return { result: `Could not update bill "${bills[idx].name}"`, ok: false };
      return { result: `Updated bill "${bills[idx].name}"${due ? ` due ${due.date}` : ''}`, ok: true };
    }

    if (action.type === 'markBillPaid') {
      const bills = loadJSON<any[]>('familyos_bills', []);
      const match = (p.match || '').toLowerCase();
      const idx = bills.findIndex(b => !b.paid && (b.id === p.id || b.name?.toLowerCase().includes(match)));
      if (idx === -1) return { result: `Unpaid bill not found: "${p.match}"`, ok: false };
      bills[idx] = { ...bills[idx], paid: true, paidAt: Date.now() };
      saveJSON('familyos_bills', bills);
      return { result: `Marked paid: "${bills[idx].name}"`, ok: true };
    }

    // ── Appointments ───────────────────────────────────────────────────────
    if (action.type === 'addAppointment') {
      const appts = loadJSON<any[]>('familyos_appointments', []);
      const title = String(p.title || p.type || 'Appointment');
      const parsed = parseHouseholdDate(p.date) ?? inferDateFromText(`${title} ${p.notes || ''} ${p.time || ''}`);
      const time = p.time ? String(p.time) : (parsed?.time || '');
      const open = appts.filter((appt) => !appt.deletedAt);
      const sameDay = open.filter((appt) => {
        if (!parsed?.date) return true;
        const existing = parseHouseholdDate(appt.date)?.date;
        return !existing || existing === parsed.date;
      });
      const existing = findNearMatch(sameDay, title, (appt) => String(appt.title || appt.type || ''));
      if (existing) {
        const patch = changedFields(existing, {
          ...(parsed?.date ? { date: parsed.date, dateTs: parsed.noonTs } : {}),
          ...(time ? { time } : {}),
          ...(p.person ? { person: p.person } : {}),
          ...(p.notes ? { notes: p.notes } : {}),
          ...(p.doctor ? { doctor: p.doctor } : {}),
        });
        if (!Object.keys(patch).length) {
          return { result: `Already on the calendar: "${existing.title || existing.type}"`, ok: true, kind: 'report' };
        }
        const next = appts.map((appt) => appt.id === existing.id ? { ...appt, ...patch } : appt);
        saveJSON('familyos_appointments', next);
        if (!confirmIds('familyos_appointments', [existing.id])) return { result: `Could not update appointment "${title}"`, ok: false };
        return { result: `Updated existing appointment "${title}"${parsed?.date ? ` on ${parsed.date}` : ''}${time ? ` at ${time}` : ''}`, ok: true, kind: 'report' };
      }
      const appt = {
        id: uid(), createdAt: Date.now(), source: 'hermes',
        person: p.person || defaultPerson,
        title,
        type: p.type || 'General',
        doctor: p.doctor || '',
        date: parsed?.date ?? null,
        dateTs: parsed?.noonTs ?? null,
        time,
        notes: p.notes || '',
      };
      saveJSON('familyos_appointments', [appt, ...appts]);
      if (!confirmIds('familyos_appointments', [appt.id])) return { result: `Appointment "${appt.title}" did not save`, ok: false };
      return { result: `Added appointment: "${appt.title}" for ${appt.person}${parsed?.date ? ` on ${parsed.date}` : ''}${time ? ` at ${time}` : ''}`, ok: true };
    }

    if (action.type === 'updateAppointment') {
      const appts = loadJSON<any[]>('familyos_appointments', []);
      const match = String(p.match || '');
      const idx = appts.findIndex((appt) => appt.id === p.id || (match && findNearMatch([appt], match, (row) => String(row.title || row.type || ''))));
      if (idx < 0) return { result: `Appointment not found: "${p.match || p.id}"`, ok: false };
      const parsed = p.date ? parseHouseholdDate(p.date) : null;
      const time = p.time ? String(p.time) : (parsed?.time || '');
      const patch = changedFields(appts[idx], {
        ...(p.title ? { title: p.title } : {}),
        ...(p.person ? { person: p.person } : {}),
        ...(p.type ? { type: p.type } : {}),
        ...(p.doctor ? { doctor: p.doctor } : {}),
        ...(p.notes ? { notes: p.notes } : {}),
        ...(parsed ? { date: parsed.date, dateTs: parsed.noonTs } : {}),
        ...(time ? { time } : {}),
      });
      if (!Object.keys(patch).length) return { result: `Appointment "${appts[idx].title || appts[idx].type}" already matches that`, ok: true, kind: 'report' };
      appts[idx] = { ...appts[idx], ...patch };
      saveJSON('familyos_appointments', appts);
      if (!confirmIds('familyos_appointments', [appts[idx].id])) return { result: `Could not update appointment`, ok: false };
      const when = parsed?.date || appts[idx].date || '';
      return { result: `Updated appointment "${appts[idx].title || appts[idx].type}"${when ? ` on ${when}` : ''}${time ? ` at ${time}` : ''}`, ok: true };
    }

    // ── Promises ───────────────────────────────────────────────────────────
    if (action.type === 'addPromise') {
      const promises = loadJSON<any[]>(KEYS.promises, []);
      const promise = {
        id: uid(), createdAt: Date.now(), completed: false, source: 'hermes',
        person: p.person || defaultPerson,
        text: p.text || 'Unnamed promise',
        dueDate: parseHouseholdDate(p.dueDate)?.noonTs ?? (p.dueDate ? inferDateFromText(String(p.text || ''))?.noonTs ?? null : null),
        priority: p.priority || 'Medium',
      };
      saveJSON(KEYS.promises, [promise, ...promises]);
      return { result: `Logged promise to ${promise.person}: "${promise.text}"`, ok: true };
    }

    if (action.type === 'completePromise') {
      const promises = loadJSON<any[]>(KEYS.promises, []);
      const match = (p.match || '').toLowerCase();
      const idx = promises.findIndex(pr => !pr.completed && (pr.id === p.id || pr.text?.toLowerCase().includes(match)));
      if (idx === -1) return { result: `Promise not found: "${p.match}"`, ok: false };
      promises[idx] = { ...promises[idx], completed: true, completedAt: Date.now() };
      saveJSON(KEYS.promises, promises);
      return { result: `Promise kept: "${promises[idx].text}"`, ok: true };
    }

    // ── Emotions ───────────────────────────────────────────────────────────
    if (action.type === 'logEmotion') {
      const emotions = loadJSON<any[]>(KEYS.emotions, []);
      const entry = {
        id: uid(), createdAt: Date.now(), source: 'hermes',
        person: p.person || defaultPerson,
        emotion: p.emotion || 'neutral',
        intensity: Math.min(5, Math.max(1, Number.parseInt(p.intensity) || 3)),
        note: p.note || '',
      };
      saveJSON(KEYS.emotions, [entry, ...emotions]);
      return { result: `Logged ${entry.emotion} (${entry.intensity}/5) for ${entry.person}`, ok: true };
    }

    // ── Meals ──────────────────────────────────────────────────────────────
    if (action.type === 'clearWeekMeals') {
      saveJSON(MEALS_STORAGE_KEY, defaultPlan());
      return { result: `Cleared the week's meal plan`, ok: true };
    }

    if (action.type === 'setMealPlan') {
      const saved = setMealPlanAction(p.day, p.meal, p.name, p.cook, {
        description: p.description, time: p.time, difficulty: p.difficulty,
        servings: p.servings, ingredients: p.ingredients, steps: p.steps,
      });
      if (!saved.ok) return saved;
      const plan = loadJSON<WeekPlan>(MEALS_STORAGE_KEY, defaultPlan());
      if (plan[p.day as Day]?.[p.meal as MealType] !== p.name) return { result: `Meal "${p.name}" did not save`, ok: false };
      return saved;
    }

    if (action.type === 'planMeals') {
      const meals = Array.isArray(p.meals) ? p.meals : [];
      if (!meals.length) return { result: 'No meals were provided', ok: false };
      const notes: string[] = [];
      let savedCount = 0;
      for (const meal of meals) {
        if (!meal || typeof meal !== 'object') { notes.push('Skipped a meal with no details'); continue; }
        const row = meal as Record<string, unknown>;
        const day = String(row.day || '');
        const slot = String(row.meal || '');
        const name = String(row.name || '').trim();
        if (!isDayName(day) || !isMealType(slot) || !name) { notes.push(`Could not plan "${name || 'untitled'}"`); continue; }
        const saved = setMealPlanAction(day, slot, name, row.cook ? String(row.cook) : undefined, {
          servings: typeof row.servings === 'number' ? row.servings : undefined,
          ingredients: Array.isArray(row.ingredients) ? row.ingredients as { name: string; quantity: number; unit: string }[] : undefined,
          steps: Array.isArray(row.steps) ? row.steps.map((step) => String(step)) : undefined,
        });
        notes.push(saved.ok ? saved.result : `Failed: ${saved.result}`);
        if (saved.ok) savedCount += 1;
      }
      if (p.shop && savedCount > 0) {
        const days = [...new Set(meals.map((meal: any) => String(meal?.day || '')).filter(isDayName))];
        const shop = planMealShopping(loadJSON(MEALS_STORAGE_KEY, defaultPlan()), loadPantry(), loadJSON('familyos_shopping', []), days, uid);
        if (shop.next) saveJSON('familyos_shopping', shop.next);
        notes.push(shop.report.summary);
      }
      const ok = savedCount === meals.length;
      return { result: notes.join('. '), ok, kind: 'report' };
    }

    if (action.type === 'addMealsToShopping') {
      const named = Array.isArray(p.days) ? p.days.map((day: unknown) => String(day)).filter(isDayName) : [];
      const count = typeof p.dayCount === 'number' ? p.dayCount : 3;
      const days = named.length ? named : upcomingWeekdays(count);
      const shop = planMealShopping(loadJSON(MEALS_STORAGE_KEY, defaultPlan()), loadPantry(), loadJSON('familyos_shopping', []), days, uid);
      if (shop.next) {
        saveJSON('familyos_shopping', shop.next);
        const ids = shop.next.map((row) => String(row.id || '')).filter(Boolean);
        if (!confirmIds('familyos_shopping', ids.slice(0, shop.report.added.length))) {
          return { result: 'Shopping list did not save', ok: false };
        }
      }
      return { result: shop.report.summary, ok: true, kind: 'report' };
    }

    if (action.type === 'saveHouseholdBatch') {
      const report = runHouseholdBatch(p, { allowMoney, defaultPerson });
      return { result: report.result, ok: report.ok, kind: 'report' };
    }

    if (action.type === 'queryHousehold') {
      const domain = String(p.domain || '');
      const money = allowMoney;
      const text = formatLiveHouseholdData({
        tasks: domain === 'tasks' ? loadJSON(KEYS.tasks, []) : undefined,
        shopping: domain === 'shopping' ? loadJSON('familyos_shopping', []) : undefined,
        appointments: domain === 'appointments' ? loadJSON('familyos_appointments', []) : undefined,
        promises: domain === 'promises' ? loadJSON(KEYS.promises, []) : undefined,
        meals: domain === 'meals' ? loadJSON(MEALS_STORAGE_KEY, defaultPlan()) : undefined,
        routines: domain === 'routines' ? loadRoutines() : undefined,
        bills: domain === 'bills' && money ? loadJSON('familyos_bills', []) : undefined,
        pantry: domain === 'pantry' ? loadPantry() : undefined,
        kidsActivities: domain === 'activities' ? loadJSON('familyos_activities_kids', []) : undefined,
        activities: domain === 'activities' ? loadJSON(KEYS.activities, []) : undefined,
        homework: domain === 'homework' ? loadJSON('familyos_homework', []) : undefined,
        includeMoney: money && domain === 'bills',
      });
      if (!['tasks', 'shopping', 'meals', 'pantry', 'bills', 'appointments', 'routines', 'activities', 'promises', 'homework'].includes(domain)) {
        return { result: `Unknown list "${domain}"`, ok: false };
      }
      if (domain === 'bills' && !money) return { result: 'Bills are not available to this account', ok: false };
      return { result: text, ok: true, kind: 'read' };
    }

    if (action.type === 'markMealCooked') {
      const day = p.day as Day;
      const meal = p.meal as MealType;
      const weekPlan = loadJSON<WeekPlan>(MEALS_STORAGE_KEY, defaultPlan());
      const ingredients = weekPlan[day]?.cookedIngredients?.[meal];
      if (!ingredients) return { result: `No recipe recorded for ${day} ${meal} — plan it from the Meals tab first`, ok: false };

      const pantryItems = loadPantry();
      savePantry(decrementPantry(pantryItems, ingredients));

      const updated = applyMealCooked(weekPlan, day, meal, ingredients, ingredients.length, ingredients.length);
      saveJSON(MEALS_STORAGE_KEY, updated);
      return { result: `Marked ${meal} cooked for ${day} and updated the pantry`, ok: true };
    }

    // ── Cars ───────────────────────────────────────────────────────────────
    if (action.type === 'addCarMaintenanceEntry') {
      const cars = loadJSON<any[]>(CARS_STORAGE_KEY, []);
      const match = (p.carMatch || '').toLowerCase();
      const idx = cars.findIndex((c) => String(c.name ?? '').toLowerCase().includes(match));
      if (idx === -1) return { result: `No car matching "${p.carMatch}"`, ok: false };

      const entry = {
        id: uid(), createdAt: Date.now(),
        type: p.type || 'Other', date: p.date || '', mileage: p.mileage || '', notes: p.notes || '',
      };
      cars[idx] = { ...cars[idx], entries: [entry, ...(cars[idx].entries || [])] };
      saveJSON(CARS_STORAGE_KEY, cars);
      return { result: `Logged ${entry.type} for ${cars[idx].name}`, ok: true };
    }

    // ── Generic domain actions ────────────────────────────────────────────
    if (action.type === 'genericAction') {
      return runGenericAction(p.domain, p.op, p.params ?? p);
    }

    // ── Home Assistant device control ─────────────────────────────────────
    if (action.type === 'controlDevice') {
      const token = await getAccessToken();
      const res = await fetch(apiUrl('/api/ha-control'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ domain: p.domain, service: p.service, entityId: p.entityId }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { result: `Couldn't control ${p.entityId}: ${data.error || res.statusText}`, ok: false };
      }
      return { result: `${p.service.replace('_', ' ')}: ${p.entityId}`, ok: true };
    }

    // ── Smart home discovery ──────────────────────────────────────────────
    if (action.type === 'discoverSmartHome') {
      const token = await getAccessToken();
      const res = await fetch(apiUrl('/api/ha-discover'), {
        headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { result: `Couldn't list devices: ${data.error || res.statusText}`, ok: false };
      }
      const data = await res.json();
      const list = (data.entities || [])
        .map((e: any) => `${e.friendly_name} (${e.entity_id}, ${e.state})`)
        .join(', ');
      return { result: data.count ? `Found ${data.count} device(s): ${list}` : 'No controllable devices found', ok: true };
    }

    // ── Targeted notification ───────────────────────────────────────────────
    if (action.type === 'notifyPerson') {
      const target = householdMembers.find(
        (m) => m.name.toLowerCase() === String(p.person || '').toLowerCase()
      );
      if (!target) return { result: `No family member named "${p.person}"`, ok: false };

      const token = await getAccessToken();
      const res = await fetch(apiUrl('/api/notify-person'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ personId: target.id, title: p.title || 'Bear House', body: p.body || p.message || '' }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        return { result: `Couldn't notify ${target.name}: ${data.error || res.statusText}`, ok: false };
      }
      return { result: `Notified ${target.name}`, ok: true };
    }

    // ── Member management (superadmin only, enforced server-side too) ──────
    if (action.type === 'manageMember') {
      const token = await getAccessToken();
      if (p.op === 'remove') {
        const target = householdMembers.find(
          (m) => m.name.toLowerCase() === String(p.person || '').toLowerCase()
        );
        if (!target) return { result: `No family member named "${p.person}"`, ok: false };
        const res = await fetch(apiUrl('/api/setup'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action: 'removeMember', memberId: target.id }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { result: `Couldn't remove ${target.name}: ${data.error || res.statusText}`, ok: false };
        return { result: `Removed ${target.name} from the family`, ok: true };
      }
      if (p.op === 'updateRole') {
        const target = householdMembers.find(
          (m) => m.name.toLowerCase() === String(p.person || '').toLowerCase()
        );
        if (!target) return { result: `No family member named "${p.person}"`, ok: false };
        const res = await fetch(apiUrl('/api/setup'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
          body: JSON.stringify({ action: 'updateRole', memberId: target.id, role: p.role }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { result: `Couldn't update ${target.name}'s role: ${data.error || res.statusText}`, ok: false };
        return { result: `Updated ${target.name}'s role to ${p.role}`, ok: true };
      }
      return { result: `Unknown member management operation: "${p.op}"`, ok: false };
    }

    // ── Memory ─────────────────────────────────────────────────────────────
    if (action.type === 'updateMemory') {
      const note = String(p.memory || '').trim();
      if (!note) return { result: 'Memory text is required', ok: false };
      const subject = householdMembers.find((member) => member.name.toLowerCase() === String(p.subject || '').trim().toLowerCase());
      const kind = p.kind || 'fact';
      const ok = await addHermesMemory(note, {
        memberId: currentMemberId || null,
        subjectMemberId: subject?.id || null,
        kind,
        importance: typeof p.importance === 'number' ? p.importance : 5,
        inferred: kind === 'pattern',
      });
      if (ok && kind === 'correction' && subject) {
        await supersedeClosestMemory(subject.id, note);
      }
      return { result: ok ? 'Memory saved' : 'Memory write queued on this device for retry', ok };
    }

    return { result: `Unknown action: ${action.type}`, ok: false };
  } catch (e: any) {
    return { result: `Error: ${e?.message}`, ok: false };
  }
}

// ─── Context builder ─────────────────────────────────────────────────────────
