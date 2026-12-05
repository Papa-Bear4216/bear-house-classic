// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Dashboard from './Dashboard';
import {
  buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  flags: { streaks_leaderboards: true, weekly_roundup: true, school_adder: true } as Record<string, boolean>,
  callClaude: vi.fn(),
  logActivity: vi.fn(),
  streak: { currentStreak: 5, activeToday: true },
  brief: [] as { emoji: string; text: string }[],
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin', color: 'amber' },
  { id: 'k1', name: 'Abriana', role: 'child', color: 'pink' },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ currentUser: MEMBERS[0], currentRole: deps.role, householdMembers: MEMBERS }),
}));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => !!deps.flags[key] }));
vi.mock('@/lib/familyos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/familyos')>();
  return { ...actual, callClaude: deps.callClaude };
});
vi.mock('@/lib/auth', () => ({ getGoogleToken: () => null }));
vi.mock('@/lib/morningBrief', () => ({ buildMorningBrief: () => deps.brief }));
vi.mock('@/lib/hermesWeather', () => ({ loadHermesWeather: async () => {} }));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));
vi.mock('@/lib/householdActivity', () => ({ logActivity: deps.logActivity }));
vi.mock('@/lib/confetti', () => ({ triggerConfetti: vi.fn() }));
vi.mock('@/lib/streaks', () => ({
  getMemberStreak: () => deps.streak,
  recordMemberActivityForToday: vi.fn(),
}));
vi.mock('@/lib/dailySuggestion', () => ({
  getDailySuggestion: () => ({ module: 'household', title: 'Knock out a chore', reason: 'Two chores are due today' }),
}));
vi.mock('@/lib/colorStyles', () => ({ getColorCardStyle: () => ({ text: 'text-amber-400' }) }));

vi.mock('./AlertModal', () => ({
  default: ({ open, title, body, loading, onClose }: any) =>
    open ? createElement('div', null, `Alert: ${title}`, loading ? 'Loading…' : body, createElement('button', { type: 'button', onClick: onClose }, 'Close alert')) : null,
}));
vi.mock('./WeatherWidget', () => ({ default: () => createElement('div', null, 'Weather widget stub') }));
vi.mock('./SystemHealth', () => ({ default: () => createElement('div', null, 'System health stub') }));
vi.mock('./MemberProfileModal', () => ({
  default: ({ memberId, onClose }: any) =>
    memberId ? createElement('div', null, `Member profile ${memberId}`, createElement('button', { type: 'button', onClick: onClose }, 'Close profile')) : null,
}));
vi.mock('./ActivityFeed', () => ({ default: () => createElement('div', null, 'Activity feed stub') }));
vi.mock('./AdhdFocusHero', () => ({
  default: ({ tasks, onComplete, activeStreak }: any) =>
    createElement('div', null, `Focus hero stub streak=${activeStreak ?? 'none'}`,
      tasks?.[0] ? createElement('button', { type: 'button', onClick: () => onComplete(tasks[0].id) }, 'Complete first task') : null),
}));
vi.mock('./MobileDailyDeck', () => ({
  default: ({ upcoming, openPromises, onNav, onQuickAdd }: any) =>
    createElement('div', null, `Daily deck stub upcoming=${upcoming?.name || 'none'} promises=${openPromises}`,
      createElement('button', { type: 'button', onClick: () => onNav('household') }, 'Deck nav'),
      createElement('button', { type: 'button', onClick: () => onQuickAdd('promises') }, 'Deck quick add')),
}));
vi.mock('./MobileActionWheel', () => ({
  default: ({ suggestion, isChild }: any) =>
    createElement('div', null, `Action wheel stub ${suggestion.title} child=${isChild}`),
}));
vi.mock('./FocusMode', () => ({
  default: ({ onExit }: any) =>
    createElement('div', null, 'Focus mode stub', createElement('button', { type: 'button', onClick: onExit }, 'Exit focus')),
}));
vi.mock('./sections/WeeklyRoundupModal', () => ({
  default: ({ open }: any) => (open ? createElement('div', null, 'Weekly roundup stub') : null),
}));
vi.mock('./sections/SchoolStuffModal', () => ({
  default: ({ open }: any) => (open ? createElement('div', null, 'School stuff stub') : null),
}));
vi.mock('./Trends', () => ({ default: () => createElement('div', null, 'Trends stub') }));

let h: Harness;
const onNav = vi.fn();
const onQuickAdd = vi.fn();

function seed() {
  const now = Date.now();
  localStorage.setItem('household_tasks', JSON.stringify([
    { id: 't1', text: 'Take out trash', person: 'Michael', priority: 'High', dueDate: now + 3600000, completed: false, createdAt: now },
    { id: 't2', text: 'Wash dishes', person: 'Abriana', priority: 'High', dueDate: now + 7200000, completed: false, createdAt: now },
    { id: 't3', text: 'Mop floors', person: 'Michael', priority: 'Low', completed: true, createdAt: now },
  ]));
  localStorage.setItem('family_promises', JSON.stringify([
    { id: 'p1', text: 'Movie night', person: 'Abriana', completed: false, createdAt: now },
  ]));
  localStorage.setItem('quality_activities', JSON.stringify([
    { id: 'a1', name: 'Park day', person: 'Abriana', scheduledAt: now + 86400000, completed: false },
  ]));
  localStorage.setItem('presence_log', JSON.stringify([
    { ts: now - 1000, present: true },
    { ts: now - 2000, present: true },
  ]));
  localStorage.setItem('emotion_logs', JSON.stringify([
    { id: 'e1', person: 'Michael', feeling: 'calm', intensity: 7, createdAt: now },
  ]));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.brief = [];
  deps.callClaude.mockResolvedValue({ text: '' });
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function renderDashboard() {
  return renderEl(h, createElement(Dashboard, { onNav, onQuickAdd }));
}

describe('Dashboard', () => {
  it('renders the hero, KPIs and person cards from live data', async () => {
    seed();
    await renderDashboard();
    expect(h.host.textContent).toContain('HotMessExpress');
    expect(h.host.textContent).toContain('Junction Command');
    expect(h.host.textContent).toContain('Tasks needing eyes');
    // 2 high-priority open tasks due today.
    expect(h.host.textContent).toContain('Daily deck stub upcoming=Park day promises=1');
    expect(h.host.textContent).toContain('Focus hero stub streak=5');
    expect(h.host.textContent).toContain('Action wheel stub Knock out a chore child=false');
    expect(h.host.textContent).toContain('Family Squad');
    expect(h.host.textContent).toContain('Michael');
    expect(h.host.textContent).toContain('Abriana');
    expect(h.host.textContent).toContain('Weather widget stub');
    expect(h.host.textContent).toContain('Activity feed stub');
    expect(h.host.textContent).toContain('System health stub');
    expect(h.host.textContent).toContain('100%');
    expect(h.host.textContent).toContain('Presence this week');
  });

  it('routes quick-action chips and KPI cards to nav and quick-add', async () => {
    seed();
    await renderDashboard();
    await click(buttonByText(h.host, 'Add Chore'));
    expect(onQuickAdd).toHaveBeenCalledWith('household');
    await click(buttonByText(h.host, 'Make Promise'));
    expect(onQuickAdd).toHaveBeenCalledWith('promises');
    await click(buttonByText(h.host, 'Plan Hangout'));
    expect(onQuickAdd).toHaveBeenCalledWith('quality');
    await click(buttonByText(h.host, 'Log Vibe'));
    expect(onQuickAdd).toHaveBeenCalledWith('emotions');
    await click(buttonByText(h.host, 'Deck nav'));
    expect(onNav).toHaveBeenCalledWith('household');
    await click(buttonByText(h.host, 'Deck quick add'));
    expect(onQuickAdd).toHaveBeenCalledWith('promises');
  });

  it('switches to the Trends tab and back', async () => {
    seed();
    await renderDashboard();
    await click(buttonByText(h.host, 'Trends'));
    expect(h.host.textContent).toContain('Trends stub');
    await click(buttonByText(h.host, 'Overview'));
    expect(h.host.textContent).not.toContain('Trends stub');
  });

  it('generates the AI daily summary into the modal', async () => {
    seed();
    deps.callClaude.mockResolvedValue({
      text: JSON.stringify({
        recommendation: 'Do the dishes first.',
        news: ['Trash day is Thursday'],
        alerts: ['Electric bill overdue'],
        outlook: 'You have got this.',
      }),
    });
    await renderDashboard();
    await click(buttonByText(h.host, 'AI Summary'));
    expect(deps.callClaude).toHaveBeenCalledOnce();
    expect(h.host.textContent).toContain('Alert: Family Sync');
    expect(h.host.textContent).toContain('Focus For Today');
    expect(h.host.textContent).toContain('Do the dishes first.');
    expect(h.host.textContent).toContain('Trash day is Thursday');
    expect(h.host.textContent).toContain('Electric bill overdue');
    expect(h.host.textContent).toContain('You have got this.');
  });

  it('shows a parse fallback when the summary is not JSON', async () => {
    seed();
    deps.callClaude.mockResolvedValue({ text: 'just some plain text' });
    await renderDashboard();
    await click(buttonByText(h.host, 'AI Summary'));
    expect(h.host.textContent).toContain('Summary generation failed to parse.');
  });

  it('opens and closes focus mode', async () => {
    seed();
    await renderDashboard();
    await click(buttonByText(h.host, 'Sprint Timer'));
    expect(h.host.textContent).toContain('Focus mode stub');
    await click(buttonByText(h.host, 'Exit focus'));
    expect(h.host.textContent).not.toContain('Focus mode stub');
  });

  it('completes a task from the focus hero and logs the activity', async () => {
    seed();
    await renderDashboard();
    await click(buttonByText(h.host, 'Complete first task'));
    expect(deps.logActivity).toHaveBeenCalledWith('Michael', 'completed "Take out trash"');
    const tasks = JSON.parse(localStorage.getItem('household_tasks') || '[]');
    expect(tasks.find((t: any) => t.id === 't1')?.completed).toBe(true);
  });

  it('shows the morning brief when there are lines', async () => {
    seed();
    deps.brief = [{ emoji: '☀️', text: 'Trash day is Thursday' }];
    await renderDashboard();
    expect(h.host.textContent).toContain('Morning Briefing');
    expect(h.host.textContent).toContain('Trash day is Thursday');
  });

  it('opens the school ingest and weekly digest modals when flagged', async () => {
    seed();
    await renderDashboard();
    await click(buttonByText(h.host, 'School Ingest'));
    expect(h.host.textContent).toContain('School stuff stub');
    await click(buttonByText(h.host, 'Weekly Digest'));
    expect(h.host.textContent).toContain('Weekly roundup stub');
  });

  it('opens a member profile from the person card', async () => {
    seed();
    await renderDashboard();
    const editBtn = h.host.querySelector('button[title="Edit profile"]');
    await click(editBtn);
    expect(h.host.textContent).toContain('Member profile u1');
    await click(buttonByText(h.host, 'Close profile'));
    expect(h.host.textContent).not.toContain('Member profile u1');
  });

  it('passes the child flag through to the action wheel', async () => {
    deps.role = 'child';
    seed();
    await renderDashboard();
    expect(h.host.textContent).toContain('Action wheel stub Knock out a chore child=true');
  });
});
