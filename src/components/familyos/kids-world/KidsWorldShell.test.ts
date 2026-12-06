// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KidsWorldShell } from './KidsWorldShell';
import {
  buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  userId: 'u1',
  playSound: vi.fn(),
  points: { 'kid-1': 50, 'kid-2': 20 } as Record<string, number>,
  redemptions: [] as { memberId: string; status: string; cost: number }[],
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin' },
  { id: 'kid-1', name: 'Abriana', role: 'child', avatar: '🦁' },
  { id: 'kid-2', name: 'Julia', role: 'child', avatar: '🐻' },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: MEMBERS.find((m) => m.id === deps.userId) || MEMBERS[0],
    currentRole: deps.role,
    householdMembers: MEMBERS,
  }),
}));
vi.mock('@/lib/monsterDenData', () => ({
  getProfileForMember: (memberId: string) => ({ memberId, activeCreatureId: 'c1', happiness: 90 }),
  updateMemberProfile: vi.fn(),
  CREATURE_ROSTER: [{ id: 'c1', name: 'Fluffy' }, { id: 'c2', name: 'Zorg' }],
}));
vi.mock('@/lib/monsterDenAudio', () => ({ monsterAudio: { playSound: deps.playSound } }));
vi.mock('@/lib/familyos', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/familyos')>();
  return { ...actual, loadPointsBalance: () => deps.points, loadRedemptions: () => deps.redemptions };
});
vi.mock('./DenRoomCanvas', () => ({ DenRoomCanvas: () => createElement('div', null, 'Den room canvas stub') }));
vi.mock('./GachaWheelModal', () => ({ GachaWheelModal: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Gacha wheel stub') : null) }));
vi.mock('./WardrobeModal', () => ({ WardrobeModal: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Wardrobe stub') : null) }));
vi.mock('./ExpeditionStation', () => ({ ExpeditionStation: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Expedition stub') : null) }));
vi.mock('./MonsterHermesDialog', () => ({ MonsterHermesDialog: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Monster Hermes stub') : null) }));
vi.mock('./BedtimeModal', () => ({ BedtimeModal: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Bedtime stub') : null) }));
vi.mock('./PetFeedingModal', () => ({ PetFeedingModal: ({ isOpen }: any) => (isOpen ? createElement('div', null, 'Pet feeding stub') : null) }));
vi.mock('@/components/familyos/arcade/ArcadeHub', () => ({ default: () => createElement('div', null, 'Arcade hub stub') }));
vi.mock('@/components/familyos/sections/RoutinesHub', () => ({ default: () => createElement('div', null, 'Routines hub stub') }));
vi.mock('@/components/familyos/sections/KidRoom', () => ({ default: () => createElement('div', null, 'Kid room stub') }));
vi.mock('@/components/familyos/sections/KidsHub', () => ({
  HomeworkTab: () => createElement('div', null, 'Homework tab stub'),
}));

let h: Harness;
const onExitKidMode = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.userId = 'u1';
  deps.points = { 'kid-1': 50, 'kid-2': 20 };
  deps.redemptions = [];
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function renderShell(props: Record<string, unknown> = {}) {
  return renderEl(h, createElement(KidsWorldShell, { onExitKidMode, ...props }));
}

describe('KidsWorldShell', () => {
  it('renders the den header with creature, happiness and spendable Bear Bucks', async () => {
    await renderShell();
    expect(h.host.textContent).toContain('MONSTER DEN');
    expect(h.host.textContent).toContain('Buddy: Fluffy');
    expect(h.host.textContent).toContain('90% Happy');
    expect(h.host.textContent).toContain('50 Bear Bucks');
    expect(h.host.textContent).toContain('Den room canvas stub');
  });

  it('subtracts pending redemption costs from the spendable balance', async () => {
    deps.redemptions = [{ memberId: 'kid-1', status: 'pending', cost: 15 }];
    await renderShell();
    expect(h.host.textContent).toContain('35 Bear Bucks');
  });

  it('switches between sibling dens and updates the balance', async () => {
    await renderShell();
    expect(h.host.textContent).toContain("Abriana's Den");
    expect(h.host.textContent).toContain("Julia's Den");
    await click(buttonByText(h.host, "Julia's Den"));
    expect(h.host.textContent).toContain('20 Bear Bucks');
  });

  it('opens each activity modal from the nav dock', async () => {
    await renderShell();
    const cases: [string, string][] = [
      ['Prize Wheel', 'Gacha wheel stub'],
      ['Dress Up', 'Wardrobe stub'],
      ['Adventure', 'Expedition stub'],
      ['Ask Hermes', 'Monster Hermes stub'],
      ['Bedtime', 'Bedtime stub'],
      ['Feed Pets', 'Pet feeding stub'],
      ['Arcade', 'Arcade hub stub'],
      ['Routines', 'Routines hub stub'],
      ['Homework', 'Homework tab stub'],
      ['My Room & Journal', 'Kid room stub'],
    ];
    for (const [label, stubText] of cases) {
      await click(buttonByText(h.host, label));
      expect(h.host.textContent).toContain(stubText);
    }
  });

  it('exits immediately for a parent with the correct math answer', async () => {
    await renderShell();
    await click(buttonByText(h.host, 'Exit'));
    expect(h.host.textContent).toContain('Exit Monster Den?');
    const input = h.host.querySelector('input[placeholder="Answer..."]') as HTMLInputElement;
    await typeInto(input, '12');
    await click(buttonByText(h.host, 'Exit', 1));
    expect(onExitKidMode).toHaveBeenCalledOnce();
  });

  it('lets a parent exit without the math answer when the role is not a child', async () => {
    await renderShell();
    await click(buttonByText(h.host, 'Exit'));
    await click(buttonByText(h.host, 'Exit', 1));
    expect(onExitKidMode).toHaveBeenCalledOnce();
  });

  it('blocks a child exit on a wrong answer with a burp and clears the input', async () => {
    deps.role = 'child';
    deps.userId = 'kid-1';
    await renderShell();
    await click(buttonByText(h.host, 'Exit'));
    const input = h.host.querySelector('input[placeholder="Answer..."]') as HTMLInputElement;
    await typeInto(input, '7');
    await click(buttonByText(h.host, 'Exit', 1));
    expect(onExitKidMode).not.toHaveBeenCalled();
    expect(deps.playSound).toHaveBeenCalledWith('burp');
    expect((h.host.querySelector('input[placeholder="Answer..."]') as HTMLInputElement).value).toBe('');
    await typeInto(h.host.querySelector('input[placeholder="Answer..."]') as HTMLInputElement, '12');
    await click(buttonByText(h.host, 'Exit', 1));
    expect(onExitKidMode).toHaveBeenCalledOnce();
  });

  it('stays in the den when the exit dialog is dismissed', async () => {
    await renderShell();
    await click(buttonByText(h.host, 'Exit'));
    await click(buttonByText(h.host, 'Stay'));
    expect(h.host.textContent).not.toContain('Exit Monster Den?');
    expect(onExitKidMode).not.toHaveBeenCalled();
  });

  it('hides the exit button when no exit handler is given', async () => {
    await renderEl(h, createElement(KidsWorldShell));
    expect(hasButton(h.host, 'Exit')).toBe(false);
  });
});
