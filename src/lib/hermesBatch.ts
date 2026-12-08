import { KEYS, loadJSON, saveJSON, uid } from './familyos';
import { normalizeShoppingCategory } from './shoppingCategories';
import { changedFields, findNearMatch } from './hermesDedupe';
import { inferDateFromText, parseHouseholdDate } from './householdDates';

export interface BatchReport {
  ok: boolean;
  result: string;
  saved: string[];
  skipped: string[];
  failed: string[];
}

interface TaskRow { id: string; text?: string; completed?: boolean; deletedAt?: number; [key: string]: unknown }
interface NamedRow { id: string; name?: string; completed?: boolean; deletedAt?: number; paid?: boolean; [key: string]: unknown }

function readBack(key: string, ids: string[]): boolean {
  const rows = loadJSON<{ id?: string }[]>(key, []);
  return ids.every((id) => rows.some((row) => row.id === id));
}

function taskDue(text: string, explicit: unknown): { ts: number | null; label: string } {
  const parsed = parseHouseholdDate(explicit) ?? (!explicit ? inferDateFromText(text) : null);
  return { ts: parsed?.noonTs ?? null, label: parsed?.date ?? '' };
}

export function runHouseholdBatch(
  params: Record<string, unknown>,
  options: { allowMoney?: boolean; defaultPerson?: string } = {},
): BatchReport {
  const allowMoney = options.allowMoney !== false;
  const defaultPerson = options.defaultPerson || 'General';
  const saved: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  const writtenIds = new Map<string, string[]>();
  const remember = (key: string, id: string) => {
    const list = writtenIds.get(key) || [];
    list.push(id);
    writtenIds.set(key, list);
  };

  const tasksIn = Array.isArray(params.tasks) ? params.tasks : [];
  if (tasksIn.length) {
    const tasks = loadJSON<TaskRow[]>(KEYS.tasks, []);
    for (const raw of tasksIn) {
      if (!raw || typeof raw !== 'object') { failed.push('task missing details'); continue; }
      const row = raw as Record<string, unknown>;
      const text = String(row.text || '').trim();
      if (!text) { failed.push('task with no title'); continue; }
      const due = taskDue(text, row.dueDate);
      const open = tasks.filter((task) => !task.completed && !task.deletedAt);
      const existing = findNearMatch(open, text, (task) => String(task.text || ''));
      if (existing) {
        const provided: Record<string, unknown> = {};
        if (row.person) provided.person = String(row.person);
        if (row.priority) provided.priority = String(row.priority);
        if (row.category) provided.category = String(row.category);
        if (row.dueDate || (!existing.dueDate && due.ts)) provided.dueDate = due.ts;
        const patch = changedFields(existing, provided);
        if (!Object.keys(patch).length) {
          skipped.push(`task "${existing.text}"`);
          continue;
        }
        Object.assign(existing, patch);
        saved.push(`updated task "${existing.text}"${due.label ? ` due ${due.label}` : ''}`);
        remember(KEYS.tasks, existing.id);
        continue;
      }
      const task: TaskRow = {
        id: uid(),
        createdAt: Date.now(),
        completed: false,
        source: 'hermes',
        text,
        person: row.person ? String(row.person) : defaultPerson,
        priority: row.priority ? String(row.priority) : 'Medium',
        category: row.category ? String(row.category) : 'General',
        dueEstimate: row.dueEstimate ? String(row.dueEstimate) : 'No Deadline',
        dueDate: due.ts,
      };
      tasks.unshift(task);
      saved.push(`task "${text}"${due.label ? ` due ${due.label}` : ''}`);
      remember(KEYS.tasks, task.id);
    }
    if (writtenIds.get(KEYS.tasks)?.length) saveJSON(KEYS.tasks, tasks);
  }

  const shoppingIn = Array.isArray(params.shopping) ? params.shopping : [];
  if (shoppingIn.length) {
    const items = loadJSON<NamedRow[]>('familyos_shopping', []);
    for (const raw of shoppingIn) {
      if (!raw || typeof raw !== 'object') { failed.push('shopping item missing details'); continue; }
      const row = raw as Record<string, unknown>;
      const name = String(row.name || '').trim();
      if (!name) { failed.push('shopping item with no name'); continue; }
      const open = items.filter((item) => !item.completed && !item.deletedAt);
      const existing = findNearMatch(open, name, (item) => String(item.name || ''));
      if (existing) {
        const provided: Record<string, unknown> = {};
        if (row.quantity) provided.quantity = String(row.quantity);
        if (row.assignedTo) provided.assignedTo = String(row.assignedTo);
        const patch = changedFields(existing, provided);
        if (!Object.keys(patch).length) {
          skipped.push(`shopping "${existing.name}"`);
          continue;
        }
        Object.assign(existing, patch);
        saved.push(`updated shopping "${existing.name}"`);
        remember('familyos_shopping', existing.id);
        continue;
      }
      const item: NamedRow = {
        id: uid(),
        createdAt: Date.now(),
        completed: false,
        source: 'hermes',
        name,
        quantity: row.quantity ? String(row.quantity) : '1',
        category: normalizeShoppingCategory(row.category, name),
        assignedTo: row.assignedTo ? String(row.assignedTo) : 'General',
      };
      items.unshift(item);
      saved.push(`shopping "${name}"`);
      remember('familyos_shopping', item.id);
    }
    if (writtenIds.get('familyos_shopping')?.length) saveJSON('familyos_shopping', items);
  }

  const billsIn = Array.isArray(params.bills) ? params.bills : [];
  if (billsIn.length && !allowMoney) {
    failed.push(`${billsIn.length} bill${billsIn.length === 1 ? '' : 's'} (admin only)`);
  } else if (billsIn.length) {
    const bills = loadJSON<NamedRow[]>('familyos_bills', []);
    for (const raw of billsIn) {
      if (!raw || typeof raw !== 'object') { failed.push('bill missing details'); continue; }
      const row = raw as Record<string, unknown>;
      const name = String(row.name || '').trim();
      const amount = typeof row.amount === 'number' ? row.amount : Number.parseFloat(String(row.amount ?? ''));
      if (!name || !Number.isFinite(amount)) { failed.push(`bill "${name || 'unnamed'}"`); continue; }
      const due = parseHouseholdDate(row.dueDate);
      const open = bills.filter((bill) => !bill.paid && !bill.deletedAt);
      const existing = findNearMatch(open, name, (bill) => String(bill.name || ''));
      if (existing) {
        const patch = changedFields(existing, {
          ...(row.dueDate ? { dueDate: due?.noonTs ?? null } : {}),
          amount,
          ...(typeof row.recurring === 'boolean' ? { recurring: row.recurring } : {}),
        });
        if (!Object.keys(patch).length) {
          skipped.push(`bill "${existing.name}"`);
          continue;
        }
        Object.assign(existing, patch);
        saved.push(`updated bill "${existing.name}"${due ? ` due ${due.date}` : ''}`);
        remember('familyos_bills', existing.id);
        continue;
      }
      const bill: NamedRow = {
        id: uid(),
        createdAt: Date.now(),
        paid: false,
        source: 'hermes',
        name,
        amount,
        dueDate: due?.noonTs ?? null,
        recurring: row.recurring === true,
        category: row.category ? String(row.category) : 'General',
      };
      bills.unshift(bill);
      saved.push(`bill "${name}"${due ? ` due ${due.date}` : ''}`);
      remember('familyos_bills', bill.id);
    }
    if (writtenIds.get('familyos_bills')?.length) saveJSON('familyos_bills', bills);
  }

  const apptsIn = Array.isArray(params.appointments) ? params.appointments : [];
  if (apptsIn.length) {
    const appts = loadJSON<NamedRow[]>('familyos_appointments', []);
    for (const raw of apptsIn) {
      if (!raw || typeof raw !== 'object') { failed.push('appointment missing details'); continue; }
      const row = raw as Record<string, unknown>;
      const title = String(row.title || row.type || '').trim();
      if (!title) { failed.push('appointment with no title'); continue; }
      const parsed = parseHouseholdDate(row.date) ?? inferDateFromText(`${title} ${row.notes || ''}`);
      const time = row.time ? String(row.time) : (parsed?.time || '');
      const open = appts.filter((appt) => !appt.deletedAt);
      const sameDay = open.filter((appt) => {
        if (!parsed) return true;
        const existingKey = parseHouseholdDate(appt.date)?.date;
        return !existingKey || existingKey === parsed.date;
      });
      const existing = findNearMatch(sameDay, title, (appt) => String(appt.title || appt.type || ''));
      if (existing && parsed && parseHouseholdDate(existing.date)?.date === parsed.date) {
        const patch = changedFields(existing, {
          ...(time ? { time } : {}),
          ...(row.notes ? { notes: String(row.notes) } : {}),
          ...(row.person ? { person: String(row.person) } : {}),
        });
        if (!Object.keys(patch).length) {
          skipped.push(`appointment "${existing.title || existing.type}"`);
          continue;
        }
        Object.assign(existing, patch);
        saved.push(`updated appointment "${title}"`);
        remember('familyos_appointments', existing.id);
        continue;
      }
      if (existing && parsed && !parseHouseholdDate(existing.date)?.date) {
        Object.assign(existing, { date: parsed.date, dateTs: parsed.noonTs, ...(time ? { time } : {}) });
        saved.push(`updated appointment "${title}" to ${parsed.date}${time ? ` ${time}` : ''}`);
        remember('familyos_appointments', existing.id);
        continue;
      }
      const appt: NamedRow = {
        id: uid(),
        createdAt: Date.now(),
        source: 'hermes',
        person: row.person ? String(row.person) : defaultPerson,
        title,
        type: row.type ? String(row.type) : title,
        doctor: row.doctor ? String(row.doctor) : '',
        date: parsed?.date ?? null,
        dateTs: parsed?.noonTs ?? null,
        time,
        notes: row.notes ? String(row.notes) : '',
      };
      appts.unshift(appt);
      saved.push(`appointment "${title}"${parsed ? ` on ${parsed.date}` : ''}${time ? ` at ${time}` : ''}`);
      remember('familyos_appointments', appt.id);
    }
    if (writtenIds.get('familyos_appointments')?.length) saveJSON('familyos_appointments', appts);
  }

  const activitiesIn = Array.isArray(params.activities) ? params.activities : [];
  if (activitiesIn.length) {
    const kids = loadJSON<NamedRow[]>('familyos_activities_kids', []);
    const quality = loadJSON<NamedRow[]>(KEYS.activities, []);
    for (const raw of activitiesIn) {
      if (!raw || typeof raw !== 'object') { failed.push('activity missing details'); continue; }
      const row = raw as Record<string, unknown>;
      const name = String(row.name || '').trim();
      if (!name) { failed.push('activity with no name'); continue; }
      const kid = row.kid ? String(row.kid) : '';
      if (kid) {
        const open = kids.filter((item) => !item.deletedAt);
        const existing = findNearMatch(open, name, (item) => String(item.name || ''));
        if (existing) {
          const patch = changedFields(existing, {
            ...(row.day ? { day: String(row.day) } : {}),
            ...(row.time ? { time: String(row.time) } : {}),
            ...(row.location ? { location: String(row.location) } : {}),
            kid,
          });
          if (!Object.keys(patch).length) { skipped.push(`activity "${existing.name}"`); continue; }
          Object.assign(existing, patch);
          saved.push(`updated activity "${existing.name}"`);
          remember('familyos_activities_kids', existing.id);
          continue;
        }
        const item: NamedRow = {
          id: uid(), createdAt: Date.now(), kid, name,
          day: row.day ? String(row.day) : '',
          time: row.time ? String(row.time) : '',
          location: row.location ? String(row.location) : '',
        };
        kids.unshift(item);
        saved.push(`activity "${name}"`);
        remember('familyos_activities_kids', item.id);
      } else {
        const open = quality.filter((item) => !item.completed && !item.deletedAt);
        const existing = findNearMatch(open, name, (item) => String(item.name || ''));
        if (existing) { skipped.push(`activity "${existing.name}"`); continue; }
        const item: NamedRow = {
          id: uid(), createdAt: Date.now(), completed: false, source: 'hermes', name,
          person: row.person ? String(row.person) : defaultPerson,
          duration: typeof row.duration === 'number' ? row.duration : 30,
          scheduledAt: parseHouseholdDate(row.scheduledAt)?.noonTs ?? Date.now(),
        };
        quality.unshift(item);
        saved.push(`activity "${name}"`);
        remember(KEYS.activities, item.id);
      }
    }
    if (writtenIds.get('familyos_activities_kids')?.length) saveJSON('familyos_activities_kids', kids);
    if (writtenIds.get(KEYS.activities)?.length) saveJSON(KEYS.activities, quality);
  }

  for (const [key, ids] of writtenIds) {
    if (!readBack(key, ids)) {
      failed.push(`write did not stick for ${key}`);
    }
  }

  if (!saved.length && !skipped.length && !failed.length) {
    failed.push('nothing to save');
  }
  const parts: string[] = [];
  if (saved.length) parts.push(`Saved ${saved.length}: ${saved.join('; ')}`);
  if (skipped.length) parts.push(`Skipped ${skipped.length} already listed: ${skipped.join('; ')}`);
  if (failed.length) parts.push(`Failed ${failed.length}: ${failed.join('; ')}`);
  return { ok: failed.length === 0 && saved.length + skipped.length > 0, result: parts.join('. ') + '.', saved, skipped, failed };
}
