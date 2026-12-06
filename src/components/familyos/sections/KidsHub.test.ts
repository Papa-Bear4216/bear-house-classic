// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import KidsHub, { HomeworkTab } from './KidsHub';
import {
  buttonByText, click, hasButton, renderEl, selectValue, setupHarness,
  teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  flags: { shared_routines: false, school_adder: false } as Record<string, boolean>,
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin' },
  { id: 'k1', name: 'Abriana', role: 'child' },
  { id: 'k2', name: 'Julia', role: 'child' },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ currentUser: MEMBERS[0], currentRole: deps.role, householdMembers: MEMBERS }),
}));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => !!deps.flags[key] }));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));
vi.mock('@/components/familyos/arcade/ArcadeHub', () => ({ default: () => createElement('div', null, 'Arcade hub stub') }));
vi.mock('./RoutinesHub', () => ({ default: () => createElement('div', null, 'Routines hub stub') }));
vi.mock('./SchoolStuffModal', () => ({ default: () => null }));
vi.mock('./KidRoom', () => ({ default: () => createElement('div', null, 'Kid room stub') }));
vi.mock('@/components/familyos/kids-world/KidsWorldShell', () => ({
  KidsWorldShell: ({ onExitKidMode }: { onExitKidMode: () => void }) =>
    createElement('div', null, 'Monster den stub', createElement('button', { type: 'button', onClick: onExitKidMode }, 'Exit den')),
}));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.flags.shared_routines = false;
  deps.flags.school_adder = false;
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function seedHomework() {
  localStorage.setItem('familyos_homework', JSON.stringify([
    { id: 'hw1', kid: 'Abriana', subject: 'Math', task: 'Times tables worksheet', dueDate: '2026-12-07', status: 'Not Started', createdAt: 1 },
    { id: 'hw2', kid: 'Julia', subject: 'English', task: 'Read chapter 4', dueDate: '2026-12-06', status: 'Done', createdAt: 2 },
    { id: 'hw3', kid: 'Abriana', subject: 'Science', task: 'Volcano poster', dueDate: '2026-12-08', status: 'In Progress', createdAt: 3 },
  ]));
}

describe('KidsHub shell', () => {
  it('renders the hero, room tab by default and the arcade shortcut', async () => {
    await renderEl(h, createElement(KidsHub));
    expect(h.host.textContent).toContain('Kids Zone');
    expect(h.host.textContent).toContain('Clubhouse & Arcade');
    expect(h.host.textContent).toContain('Kid room stub');
    expect(hasButton(h.host, 'Arcade')).toBe(true);
  });

  it('shows the Routines tab only when the flag is on', async () => {
    await renderEl(h, createElement(KidsHub));
    expect(hasButton(h.host, 'Routines')).toBe(false);
    deps.flags.shared_routines = true;
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Routines'));
    expect(h.host.textContent).toContain('Routines hub stub');
  });

  it('enters the Monster Den and exits back to the hub', async () => {
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'ENTER MONSTER DEN'));
    expect(h.host.textContent).toContain('Monster den stub');
    expect(h.host.textContent).not.toContain('Kids Zone');
    await click(buttonByText(h.host, 'Exit den'));
    expect(h.host.textContent).toContain('Kids Zone');
  });

  it('shows the arcade hub from the hero shortcut', async () => {
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Arcade', 1));
    expect(h.host.textContent).toContain('Arcade hub stub');
  });

  it('badges the homework tab with the open count and clears it when done', async () => {
    seedHomework();
    await renderEl(h, createElement(KidsHub));
    const hwTab = buttonByText(h.host, 'Homework');
    expect(hwTab.textContent).toContain('2');
    await click(hwTab);
    // Mark the remaining open items Done via their status selects, then
    // switch tabs and back: the badge recomputes from storage on re-render.
    const selects = Array.from(h.host.querySelectorAll('select'));
    for (const s of selects) await selectValue(s as HTMLSelectElement, 'Done');
    await click(buttonByText(h.host, 'Grades'));
    await click(buttonByText(h.host, 'Homework'));
    expect(buttonByText(h.host, 'Homework').textContent).toBe('📚Homework');
  });
});

describe('HomeworkTab', () => {
  it('lists active homework, hides done items behind the line-through and filters by kid', async () => {
    seedHomework();
    await renderEl(h, createElement(HomeworkTab, { isAdm: true, kids: ['Abriana', 'Julia'] }));
    expect(h.host.textContent).toContain('Times tables worksheet');
    expect(h.host.textContent).toContain('Volcano poster');
    expect(h.host.textContent).toContain('Read chapter 4');
    await click(buttonByText(h.host, 'Julia'));
    expect(h.host.textContent).not.toContain('Times tables worksheet');
    expect(h.host.textContent).toContain('Read chapter 4');
    await click(buttonByText(h.host, 'All'));
    expect(h.host.textContent).toContain('Times tables worksheet');
  });

  it('adds a homework item through the form and persists it', async () => {
    seedHomework();
    await renderEl(h, createElement(HomeworkTab, { isAdm: true, kids: ['Abriana', 'Julia'] }));
    await click(buttonByText(h.host, 'Add'));
    await typeInto(h.host.querySelector('input[placeholder="Describe the homework..."]') as HTMLInputElement, 'Spelling list 12');
    await click(buttonByText(h.host, 'Add', 1));
    expect(h.host.textContent).toContain('Spelling list 12');
    const stored = JSON.parse(localStorage.getItem('familyos_homework') || '[]');
    expect(stored.some((i: any) => i.task === 'Spelling list 12')).toBe(true);
  });

  it('does not add an empty task and shows the empty state when there is none', async () => {
    await renderEl(h, createElement(HomeworkTab, { isAdm: true, kids: ['Abriana'] }));
    expect(h.host.textContent).toContain('No homework items.');
    await click(buttonByText(h.host, 'Add'));
    await click(buttonByText(h.host, 'Add', 1));
    expect(h.host.textContent).toContain('No homework items.');
  });

  it('deletes an item for admins and hides the delete control for non-admins', async () => {
    seedHomework();
    await renderEl(h, createElement(HomeworkTab, { isAdm: true, kids: ['Abriana', 'Julia'] }));
    const row = Array.from(h.host.querySelectorAll('div')).find((d) => d.textContent?.includes('Volcano poster'));
    expect(row).toBeTruthy();
    // Delete button is the trash button inside the item row.
    const item = (h.host.textContent.match(/Volcano poster/g) || []).length;
    expect(item).toBe(1);
    const trashButtons = h.host.querySelectorAll('button');
    expect(trashButtons.length).toBeGreaterThan(0);
    // Click the delete button next to the Volcano poster row.
    const rows = Array.from(h.host.querySelectorAll('.space-y-2 > div'));
    const volcanoRow = rows.find((r) => r.textContent?.includes('Volcano poster'));
    await click(volcanoRow?.querySelector('button'));
    expect(h.host.textContent).not.toContain('Volcano poster');

    await renderEl(h, createElement(HomeworkTab, { isAdm: false, kids: ['Abriana'] }));
    expect(h.host.querySelectorAll('button').length).toBeGreaterThan(0);
    // No trash buttons: only filter/add controls remain (no svg-trash buttons).
    expect(h.host.innerHTML).not.toContain('lucide-trash2');
  });
});

describe('GradesTab (via shell)', () => {
  it('lists grades and adds one with a letter grade', async () => {
    localStorage.setItem('familyos_grades', JSON.stringify([
      { id: 'g1', kid: 'Abriana', subject: 'Math', grade: '95', date: '2026-12-01', notes: 'Quiz', createdAt: 1 },
      { id: 'g2', kid: 'Julia', subject: 'Science', grade: 'B+', date: '2026-12-02', notes: '', createdAt: 2 },
    ]));
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Grades'));
    expect(h.host.textContent).toContain('95');
    expect(h.host.textContent).toContain('B+');
    await click(buttonByText(h.host, 'Add Grade'));
    await typeInto(h.host.querySelector('input[placeholder="e.g. 95, A+"]') as HTMLInputElement, 'A');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('A');
    await click(buttonByText(h.host, 'Julia'));
    expect(h.host.textContent).not.toContain('95');
  });

  it('shows the empty state and refuses a blank grade', async () => {
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Grades'));
    expect(h.host.textContent).toContain('No grades logged.');
    await click(buttonByText(h.host, 'Add Grade'));
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('No grades logged.');
  });
});

describe('ActivitiesTab (via shell)', () => {
  it('groups activities by kid and adds one', async () => {
    localStorage.setItem('familyos_activities_kids', JSON.stringify([
      { id: 'a1', kid: 'Abriana', name: 'Soccer', day: 'Tuesday', time: '4:00 PM', location: 'City Park', createdAt: 1 },
    ]));
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Activities'));
    expect(h.host.textContent).toContain('Soccer');
    expect(h.host.textContent).toContain('Tuesday · 4:00 PM · City Park');
    expect(h.host.textContent).toContain('No activities scheduled.');
    await click(buttonByText(h.host, 'Add Activity'));
    await typeInto(h.host.querySelector('input[placeholder="e.g. Soccer"]') as HTMLInputElement, 'Piano');
    await click(buttonByText(h.host, 'Add', 1));
    expect(h.host.textContent).toContain('Piano');
  });
});

describe('AllowanceTab (via shell)', () => {
  it('computes the balance and adds earned/spent entries', async () => {
    localStorage.setItem('familyos_allowance', JSON.stringify([
      { id: 'al1', kid: 'Abriana', amount: 10, type: 'earned', reason: 'Chores', date: '2026-12-01', createdAt: 1 },
      { id: 'al2', kid: 'Abriana', amount: 3, type: 'spent', reason: 'Candy', date: '2026-12-02', createdAt: 2 },
      { id: 'al3', kid: 'Julia', amount: 20, type: 'earned', reason: 'Babysitting', date: '2026-12-01', createdAt: 3 },
    ]));
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Allowance'));
    expect(h.host.textContent).toContain("$7.00");
    expect(h.host.textContent).toContain('Chores');
    expect(h.host.textContent).toContain('+$10.00');
    expect(h.host.textContent).toContain('-$3.00');
    await click(buttonByText(h.host, 'Julia'));
    expect(h.host.textContent).toContain('$20.00');
    expect(h.host.textContent).not.toContain('Chores');
  });

  it('adds an entry and shows the empty state when there is none', async () => {
    await renderEl(h, createElement(KidsHub));
    await click(buttonByText(h.host, 'Allowance'));
    expect(h.host.textContent).toContain('No allowance entries yet.');
    await click(buttonByText(h.host, 'Add Entry'));
    await typeInto(h.host.querySelector('input[placeholder="0.00"]') as HTMLInputElement, '5');
    await typeInto(h.host.querySelector('input[placeholder="e.g. Chores, Treat"]') as HTMLInputElement, 'Dishes');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('$5.00');
    expect(h.host.textContent).toContain('Dishes');
  });
});
