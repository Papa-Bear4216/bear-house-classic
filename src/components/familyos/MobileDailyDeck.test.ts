// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import MobileDailyDeck from './MobileDailyDeck';
import { buttonByLabel, buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

let h: Harness;
const onNav = vi.fn();
const onQuickAdd = vi.fn();

const baseProps = {
  focusCard: createElement('div', null, 'Focus: take out the trash'),
  upcoming: { name: 'Soccer practice', person: 'Abriana', scheduledAt: new Date('2026-12-06T16:00:00').getTime() },
  openPromises: 2,
  isChild: false,
  onNav,
  onQuickAdd,
};

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('MobileDailyDeck', () => {
  it('renders all three moments with focus card, upcoming plan and promise count', async () => {
    await renderEl(h, createElement(MobileDailyDeck, baseProps));
    expect(h.host.textContent).toContain('Your day, your way.');
    expect(h.host.textContent).toContain('Focus: take out the trash');
    expect(h.host.textContent).toContain('Soccer practice');
    expect(h.host.textContent).toContain('with Abriana');
    expect(h.host.textContent).toContain('2 promises to keep close.');
    expect(h.host.textContent).toContain('01 / 03');
    expect(buttonByLabel(h.host, 'Previous moment').disabled).toBe(true);
  });

  it('routes adult CTAs to quick-add and nav', async () => {
    await renderEl(h, createElement(MobileDailyDeck, baseProps));
    await click(buttonByText(h.host, 'Plan time together'));
    expect(onQuickAdd).toHaveBeenCalledWith('quality');
    await click(buttonByText(h.host, 'Make a promise'));
    expect(onQuickAdd).toHaveBeenCalledWith('promises');
    await click(buttonByText(h.host, 'See promises'));
    expect(onNav).toHaveBeenCalledWith('promises');
  });

  it('routes child CTAs to nav and hides the adult promise link', async () => {
    await renderEl(h, createElement(MobileDailyDeck, { ...baseProps, isChild: true }));
    expect(h.host.textContent).toContain('Every little win counts.');
    await click(buttonByText(h.host, 'See your family'));
    expect(onNav).toHaveBeenCalledWith('family');
    await click(buttonByText(h.host, 'See your rewards'));
    expect(onNav).toHaveBeenCalledWith('rewards');
    expect(hasButton(h.host, 'See promises')).toBe(false);
  });

  it('uses singular copy for one open promise and an inviting empty state for none', async () => {
    await renderEl(h, createElement(MobileDailyDeck, { ...baseProps, openPromises: 1 }));
    expect(h.host.textContent).toContain('1 promise to keep close.');
    await renderEl(h, createElement(MobileDailyDeck, { ...baseProps, openPromises: 0 }));
    expect(h.host.textContent).toContain('Make a moment matter.');
    expect(hasButton(h.host, 'See promises')).toBe(false);
  });

  it('invites making plans when nothing is upcoming', async () => {
    await renderEl(h, createElement(MobileDailyDeck, { ...baseProps, upcoming: null }));
    expect(h.host.textContent).toContain('Leave room for something good.');
    expect(h.host.textContent).toContain('Nothing on the calendar? Make a little time together.');
  });

  it('moves through moments with dots and arrows', async () => {
    await renderEl(h, createElement(MobileDailyDeck, baseProps));
    await click(buttonByLabel(h.host, 'Next moment'));
    expect(h.host.textContent).toContain('02 / 03');
    await click(h.host.querySelector('button[aria-label="Show Stay close"]'));
    expect(h.host.textContent).toContain('03 / 03');
    expect(buttonByLabel(h.host, 'Next moment').disabled).toBe(true);
    await click(buttonByLabel(h.host, 'Previous moment'));
    expect(h.host.textContent).toContain('02 / 03');
  });
});
