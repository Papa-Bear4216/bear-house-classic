import { DAYS, MEALS, defaultPlan, type Day, type MealType, type WeekPlan } from '../components/familyos/sections/mealPlannerShared';
import { calendarKeyFromUnknown, daysUntilChicago, formatChicagoToday } from './householdDates';

const CAP = 40;

function rows(value: unknown): Record<string, any>[] {
  return Array.isArray(value) ? value as Record<string, any>[] : [];
}

function capNote(total: number, shown: number): string {
  if (total <= shown) return '';
  return ` …and ${total - shown} more (ask me to look up the rest)`;
}

function taskDueLabel(task: Record<string, any>, now: number): string {
  const key = calendarKeyFromUnknown(task.dueDate, now);
  return key ? `, due ${key}` : '';
}

export interface LiveHouseholdInput {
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
  emotions?: unknown;
  medications?: unknown;
  homework?: unknown;
  expenses?: unknown;
  weather?: string;
  includeMoney?: boolean;
}

export function formatLiveHouseholdData(data: LiveHouseholdInput, now = Date.now()): string {
  const includeMoney = data.includeMoney !== false;
  const openTasks = rows(data.tasks).filter((task) => !task.completed && !task.deletedAt);
  const shownTasks = openTasks.slice(0, CAP);
  const overdue = openTasks.filter((task) => {
    const days = daysUntilChicago(task.dueDate, now);
    return days != null && days < 0;
  }).length;
  const shopping = rows(data.shopping).filter((item) => !item.completed && !item.deletedAt);
  const shownShopping = shopping.slice(0, CAP);
  const todayKey = formatChicagoToday(now).split(' ').pop() || '';
  const appointments = rows(data.appointments)
    .filter((item) => !item.deletedAt)
    .filter((item) => {
      if (item.date == null || item.date === '') return true;
      const key = calendarKeyFromUnknown(item.date, now);
      return !key || key >= todayKey;
    })
    .sort((a, b) => String(calendarKeyFromUnknown(a.date, now) || '').localeCompare(String(calendarKeyFromUnknown(b.date, now) || '')))
    .slice(0, CAP);
  const promises = rows(data.promises).filter((promise) => !promise.completed && !promise.deletedAt);
  const shownPromises = promises.slice(0, CAP);
  const lines: string[] = [
    `TODAY (America/Chicago): ${formatChicagoToday(now)}. Save dates as YYYY-MM-DD for this timezone.`,
    `OPEN TASKS (${openTasks.length} total, showing ${shownTasks.length}):`,
    shownTasks.map((task) => `[${String(task.id || '').slice(-4)}] "${task.text || ''}" → ${task.person || ''}${task.priority ? ` (${task.priority}` : ''}${taskDueLabel(task, now)}${task.priority ? ')' : ''}`).join(' | ') || 'none',
    `OVERDUE: ${overdue} tasks`,
    `SHOPPING (${shopping.length} items, showing ${shownShopping.length}): ${shownShopping.map((item) => `${item.name || ''} ×${item.quantity || 1}`).join(', ') || 'empty'}${capNote(shopping.length, shownShopping.length)}`,
  ];

  if (includeMoney) {
    const bills = rows(data.bills).filter((bill) => !bill.paid && !bill.deletedAt);
    const shownBills = bills.slice(0, CAP);
    lines.push(`BILLS UNPAID: (${bills.length} total, showing ${shownBills.length}) ${shownBills.map((bill) => {
      const due = calendarKeyFromUnknown(bill.dueDate, now);
      return `${bill.name} $${bill.amount}${due ? ` due ${due}` : ''}`;
    }).join(', ') || 'none'}`);
    if (data.expenses !== undefined) {
      const expenses = rows(data.expenses);
      lines.push(expenses.length
        ? `FINANCE: ${expenses.length} tracked expenses, most recent: ${expenses.slice(0, 8).map((expense) => `${expense.notes || expense.category} $${expense.amount} (${expense.date})`).join(', ')}`
        : 'FINANCE: no expenses synced yet — bank not connected or sync hasn\'t been run in the Finance tab');
    }
  } else {
    lines.push('BILLS UNPAID: not available to this account');
    lines.push('FINANCE: not available to this account');
  }

  lines.push(`APPOINTMENTS (${appointments.length} upcoming shown): ${appointments.map((item) => {
    const when = calendarKeyFromUnknown(item.date, now);
    const time = item.time ? ` ${item.time}` : '';
    return `${item.person || ''}: ${item.title || item.type || ''}${when ? ` (${when}${time})` : ''}`;
  }).join(' | ') || 'none'}`);
  lines.push(`OPEN PROMISES (${promises.length} total, showing ${shownPromises.length}): ${shownPromises.map((promise) => `${promise.person || ''}: "${promise.text || ''}"`).join(' | ') || 'none'}`);

  const plan = (data.meals && typeof data.meals === 'object' ? data.meals : defaultPlan()) as WeekPlan;
  const mealBits = DAYS.map((day) => {
    const slot = plan[day as Day];
    if (!slot) return `${day}: not planned`;
    const parts = MEALS.map((meal) => {
      const name = String(slot[meal] || '').trim();
      if (!name) return `${meal[0]}: —`;
      const ingredients = slot.cookedIngredients?.[meal as MealType];
      const ing = ingredients?.length ? ` [${ingredients.map((item) => item.name).slice(0, 6).join(', ')}]` : '';
      return `${meal[0]}: ${name}${ing}`;
    });
    return `${day}: ${parts.join(' ')}`;
  });
  lines.push(`WEEK MEALS: ${mealBits.join(' | ')}`);

  const pantry = rows(data.pantry);
  if (data.pantry !== undefined || pantry.length) {
    const low = pantry.filter((item) => Number(item.quantity) <= 1);
    lines.push(`PANTRY LOW/OUT (${low.length}): ${low.length ? low.slice(0, CAP).map((item) => `${item.name} (${item.quantity}${item.unit || ''})`).join(', ') : 'nothing low'}`);
    lines.push(`PANTRY STOCK (${pantry.length}): ${pantry.length ? pantry.slice(0, CAP).map((item) => `${item.name} (${item.quantity} ${item.unit || 'count'})`).join(', ') : 'empty'}${capNote(pantry.length, Math.min(pantry.length, CAP))}`);
  }

  const routines = rows(data.routines).filter((routine) => !routine.deletedAt);
  if (data.routines !== undefined) {
    lines.push(`KIDS ROUTINES (${routines.length}): ${routines.length ? routines.slice(0, 12).map((routine) => {
      const steps = Array.isArray(routine.steps) ? routine.steps.map((step: { title?: string }) => step.title).filter(Boolean).join(', ') : '';
      return `${routine.title}${steps ? ` (${steps})` : ''}`;
    }).join(' | ') : 'none'}`);
  }

  const kidActivities = rows(data.kidsActivities).filter((item) => !item.deletedAt);
  if (data.kidsActivities !== undefined) {
    lines.push(`KIDS ACTIVITIES (${kidActivities.length}): ${kidActivities.slice(0, CAP).map((item) => `${item.kid || ''}: ${item.name || ''}${item.day ? ` ${item.day}` : ''}${item.time ? ` ${item.time}` : ''}`).join(' | ') || 'none'}`);
  }
  const activities = rows(data.activities).filter((item) => !item.completed && !item.deletedAt);
  if (data.activities !== undefined) {
    lines.push(`QUALITY ACTIVITIES (${activities.length}): ${activities.slice(0, CAP).map((item) => `${item.person || ''}: ${item.name || ''}`).join(' | ') || 'none'}`);
  }

  if (data.emotions !== undefined) {
    const emotions = rows(data.emotions).slice(0, 12);
    lines.push(`RECENT EMOTIONS: ${emotions.length ? emotions.map((entry) => `${entry.person} felt ${entry.emotion || entry.feeling} (${entry.intensity}/5)`).join(' | ') : 'none'}`);
  }
  if (data.weather !== undefined) lines.push(`WEATHER: ${data.weather || 'not loaded yet'}`);
  if (data.medications !== undefined) {
    const medications = rows(data.medications).slice(0, CAP);
    lines.push(`MEDICATIONS (${rows(data.medications).length} total, showing ${medications.length}): ${medications.length ? medications.map((med) => `${med.person}: ${med.name}${med.nextRefill ? ` (refill ${med.nextRefill})` : ''}`).join(' | ') : 'none tracked'}`);
  }
  if (data.homework !== undefined) {
    const homework = rows(data.homework).filter((item) => item.status !== 'done' && item.status !== 'complete');
    const shown = homework.slice(0, CAP);
    lines.push(`HOMEWORK OPEN (${homework.length} total, showing ${shown.length}): ${shown.length ? shown.map((item) => `${item.kid}: ${item.subject} - ${item.task}${item.dueDate ? ` (due ${item.dueDate})` : ''}`).join(' | ') : 'none'}`);
  }
  lines.push('Only mention tasks, shopping items, meals, routines, bills, and appointments that appear above. If it is not listed, say you do not see it. Never invent chores.');
  return lines.join('\n');
}
